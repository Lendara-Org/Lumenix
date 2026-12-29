import {
  TESTNET,
  UnconfirmedTransaction,
  SubmissionProblem,
  assetAt,
  replacementVaultAddress,
  usdcVaultAddress,
  vaultAddress,
  type ActivityEvent,
  type OwnerAction,
  type Vault,
  type VaultAsset,
  type WalletState,
} from "@peep/stellar";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  LinkProblem,
  linkResult,
  PayeeProblem,
  type OrderSummary,
  type PayeeName,
} from "./link.ts";
import type { Bot, Services } from "./services.ts";
import { recover, sendOnce } from "./pending.ts";
import { ONE } from "./text.ts";

export interface Account {
  address: string;
  wallet: WalletState;
  vaultId: string;
  vault: Vault | null;
  /** What this vault holds, and how much. */
  asset: VaultAsset;
  balance: bigint;
  /** Offered next to an XLM vault. Its vault is null until the owner creates it. */
  usdc: { vault: Vault | null; balance: bigint } | null;
  /** The XLM vault to go back to from the USDC one. */
  xlmVaultId: string;
  /** The other vault of this wallet, if it had one replaced. */
  other: { id: string; vault: Vault; xlm: bigint } | null;
  activity: ActivityEvent[];
  orders: OrderSummary[];
  payeeNames: PayeeName[];
  activityUnavailable: boolean;
  staleLink: boolean;
  signedIn: boolean;
  bot: Bot | null;
  /** The X account that may give orders, known after signing in on this browser. */
  xHandle: string | null;
  /** AQUA for 1 XLM right now. Null when the pool does not answer. */
  price: bigint | null;
  /** Unix seconds of this reading. */
  readAt: number;
}

/** Kept as it came, so that the page can explain it in any language. */
export interface Problem {
  error: unknown;
}

export type Stage = "preparing" | "signing" | "confirming";

export type AccountStatus = "restoring" | "disconnected" | "ready";

/** Never blocks the vault in use. */
async function readOther({ stellar }: Services, owner: string, current: string) {
  const replacement = replacementVaultAddress(owner);
  const id = current === replacement ? vaultAddress(owner) : replacement;
  try {
    const [vault, xlm] = await Promise.all([
      stellar.findVault(owner, id),
      stellar.balance(TESTNET.assets.XLM.contract, id),
    ]);
    return vault && { id, vault, xlm };
  } catch {
    return null;
  }
}

async function readUsdc({ stellar }: Services, owner: string): Promise<Account["usdc"]> {
  const id = usdcVaultAddress(owner);
  try {
    const vault = await stellar.findVault(owner, id);
    const balance = vault ? await stellar.balance(TESTNET.assets.USDC.contract, id) : 0n;
    return { vault, balance };
  } catch {
    return null;
  }
}

/** Varial keeps its permission for this site, so signing out has to be remembered here. */
const SIGNED_OUT = "peep:signed-out";

async function readAccount(
  services: Services,
  address: string,
  selected?: string,
): Promise<Account> {
  const { stellar } = services;
  const session = await services.x.session();
  const linked = session?.wallet === address ? session.vault : null;
  const preferred = selected ?? localStorage.getItem("peep:vault:" + address) ?? linked;
  const vaultId = preferred ?? vaultAddress(address);
  const [wallet, vault, bot, price] = await Promise.all([
    stellar.wallet(address),
    stellar.findVault(address, vaultId),
    services.bot(),
    stellar.quote(ONE).catch(() => null),
  ]);
  if (!vault && preferred) throw new Error("Missing vault");
  const asset = assetAt(address, vaultId);
  const replacement = replacementVaultAddress(address);
  const [other, usdc] =
    vault && asset === "XLM"
      ? await Promise.all([
          readOther(services, address, vaultId),
          bot?.payments ? readUsdc(services, address) : null,
        ])
      : [null, null];
  const xlmVaultId =
    asset === "USDC" && (await stellar.findVault(address, replacement).catch(() => null))
      ? replacement
      : vaultAddress(address);
  const [balance, activity, orders] = vault
    ? await Promise.all([
        stellar.balance(TESTNET.assets[asset].contract, vaultId),
        // Old events are nice to have; the vault works without them.
        stellar.activity(vaultId).catch(() => null),
        session?.wallet === address ? services.x.orders(address, vaultId).catch(() => null) : [],
      ])
    : [0n, [], []];
  const payeeNames =
    bot?.payments && session?.wallet === address
      ? await services.x.payees(address).catch(() => [])
      : [];
  const readAt = Math.floor(Date.now() / 1000);
  const xHandle = session?.wallet === address ? session.xHandle : null;
  const link = asset === "USDC" ? session?.usdc : session;
  const staleLink = !!xHandle && (link?.vault !== vaultId || link.generation !== vault?.generation);
  return {
    address,
    wallet,
    vaultId,
    vault,
    asset,
    balance,
    usdc,
    xlmVaultId,
    other,
    activityUnavailable: activity === null || orders === null,
    orders: orders ?? [],
    payeeNames,
    activity: activity ?? [],
    bot,
    xHandle,
    staleLink,
    signedIn: session?.wallet === address,
    price,
    readAt,
  };
}

/** The vault comes from the network. Only the link with X comes from the API. */
export function useAccount(services: Services) {
  const [status, setStatus] = useState<AccountStatus>("restoring");
  const [account, setAccount] = useState<Account | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [problem, setProblem] = useState<Problem | null>(() => {
    const result = linkResult(window.location.search);
    return result && { error: new LinkProblem(result) };
  });
  const [lastHash, setLastHash] = useState<string | null>(null);
  const [recoveredHash, setRecoveredHash] = useState<string | null>(null);
  const [pendingHash, setPendingHash] = useState<string | null>(null);
  const [connected, setConnected] = useState<string | null>(null);
  const busy = useRef(false);
  const reading = useRef(0);

  const load = useCallback(
    async (address: string, selected?: string) => {
      const id = ++reading.current;
      setConnected(address);
      setAccount((old) => (old?.address === address ? old : null));
      try {
        const hash = await recover(services, address);
        if (id !== reading.current) return;
        setPendingHash(null);
        if (hash) {
          setRecoveredHash(hash);
          setLastHash(hash);
          setProblem(null);
        }
      } catch (error) {
        if (id !== reading.current) return;
        setPendingHash(error instanceof UnconfirmedTransaction ? error.hash : null);
        if (error instanceof UnconfirmedTransaction || error instanceof SubmissionProblem)
          setProblem({ error });
        else throw error;
      }
      const next = await readAccount(services, address, selected).catch((error: unknown) => {
        if (id !== reading.current) return null;
        throw error;
      });
      if (!next || id !== reading.current) return;
      if (
        next.vault &&
        (selected ||
          (next.vaultId !== vaultAddress(address) &&
            !localStorage.getItem("peep:vault:" + address)))
      )
        localStorage.setItem("peep:vault:" + address, next.vaultId);
      setAccount(next);
      setStatus("ready");
    },
    [services],
  );

  /** One thing at a time, so a double click never asks for two signatures. */
  const attempt = useCallback(async (task: () => Promise<void>): Promise<boolean> => {
    if (busy.current) return false;
    ++reading.current;
    busy.current = true;
    setProblem(null);
    setStage("preparing");
    try {
      await task();
      return true;
    } catch (error) {
      if (error instanceof UnconfirmedTransaction) setPendingHash(error.hash);
      setProblem({ error });
      return false;
    } finally {
      busy.current = false;
      setStage(null);
    }
  }, []);

  // The result was read above; reloading must not repeat it.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("x")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  useEffect(() => {
    let current = true;
    let syncing = false;
    const isBusy = () => busy.current;
    const sync = async () => {
      if (isBusy() || syncing) return;
      syncing = true;
      let address: string | null = null;
      try {
        const id = reading.current;
        address = localStorage.getItem(SIGNED_OUT) ? null : await services.wallet.restore();
        if (!current || busy.current || id !== reading.current) return;
        if (address) await load(address);
        else {
          ++reading.current;
          setConnected(null);
          setPendingHash(null);
          setAccount(null);
          setStatus("disconnected");
        }
      } catch (error) {
        if (!current || busy.current) return;
        if (!address) {
          setConnected(null);
          setAccount(null);
          setPendingHash(null);
        }
        setProblem({ error });
        setStatus((previous) => (previous === "restoring" ? "disconnected" : previous));
      } finally {
        syncing = false;
      }
    };
    void sync();
    // Coming back from the wallet or from X is when things have changed.
    const onFocus = () => void sync();
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void sync();
    }, 20_000);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [services, load]);

  useEffect(() => {
    if (!lastHash) return;
    const timer = setTimeout(() => {
      setLastHash(null);
    }, 8_000);
    return () => {
      clearTimeout(timer);
    };
  }, [lastHash]);

  const connect = () =>
    attempt(async () => {
      const address = await services.wallet.connect();
      localStorage.removeItem(SIGNED_OUT);
      // User-initiated only. API downtime or declining a message must not block custody.
      try {
        if ((await services.x.session())?.wallet !== address && (await services.bot()))
          await prove(address);
      } finally {
        await load(address);
      }
    });

  const fund = (address: string) =>
    attempt(async () => {
      await services.fund(address);
      await load(address);
    });

  const submit = async (address: string, action: OwnerAction, selected?: string) => {
    const hash = await sendOnce(services, address, action, setStage);
    setLastHash(hash);
    try {
      await load(address, selected);
    } catch {
      setAccount(null);
      setStatus("disconnected");
      setProblem({ error: new Error("Reload required") });
    }
  };
  const run = (address: string, action: OwnerAction) => attempt(() => submit(address, action));
  const prove = async (address: string) => {
    setStage("signing");
    await services.x.signIn(address, (message) => services.wallet.signMessage(message, address));
    if ((await services.x.session())?.wallet !== address) throw new LinkProblem("failed");
  };
  /** The old vault keeps its XLM and its rules until the owner opens it again. */
  const replaceVault = (address: string, vault: string) =>
    attempt(() =>
      submit(address, { kind: "replaceVault", vault }, replacementVaultAddress(address)),
    );
  const createUsdcVault = (address: string) =>
    attempt(() => submit(address, { kind: "createUsdcVault" }, usdcVaultAddress(address)));
  /** The name goes first: alone it allows nothing, and an approval without it would be unusable. */
  const approvePayee = (address: string, vault: string, payee: PayeeName & { allowance: bigint }) =>
    attempt(async () => {
      const { handle, address: wallet, allowance } = payee;
      const recipient = await services.stellar.wallet(wallet);
      if (!recipient.exists) throw new PayeeProblem("missing");
      if (assetAt(address, vault) === "USDC" && recipient.usdc === null)
        throw new PayeeProblem("noUsdc");
      if ((await services.x.session())?.wallet !== address) await prove(address);
      setStage("preparing");
      await services.x.savePayee({ handle, address: wallet });
      await submit(address, { kind: "setPayee", vault, payee: wallet, allowance });
    });
  const linkX = (address: string) =>
    attempt(async () => {
      await prove(address);
      services.visit(await services.x.start(account?.vaultId));
    });
  const unlinkX = (address: string) =>
    attempt(async () => {
      await prove(address);
      await services.x.unlink();
      await load(address);
    });
  const login = (address: string) =>
    attempt(async () => {
      await prove(address);
      await load(address);
    });
  /** Leaves the dashboard until the visitor connects again. Nothing changes on the network. */
  const logout = () =>
    attempt(async () => {
      // Without a session, which includes an API that does not answer, there is nothing to close.
      if (await services.x.session()) await services.x.logout();
      localStorage.setItem(SIGNED_OUT, "1");
      ++reading.current;
      setConnected(null);
      setPendingHash(null);
      setLastHash(null);
      setAccount(null);
      setStatus("disconnected");
    });
  const selectVault = (address: string, id: string) => attempt(() => load(address, id));
  const refresh = (address: string) => attempt(() => load(address));

  return {
    status,
    connected,
    login,
    account,
    stage,
    problem,
    lastHash,
    recoveredHash,
    pendingHash,
    connect,
    fund,
    run,
    approvePayee,
    replaceVault,
    createUsdcVault,
    linkX,
    unlinkX,
    logout,
    selectVault,
    refresh,
    clearProblem: () => {
      setProblem(null);
    },
    dismissHash: () => {
      setLastHash(null);
    },
  };
}
