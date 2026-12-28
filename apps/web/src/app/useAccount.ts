import {
  TESTNET,
  UnconfirmedTransaction,
  SubmissionProblem,
  vaultAddress,
  type ActivityEvent,
  type OwnerAction,
  type Vault,
  type WalletState,
} from "@peep/stellar";
import { useCallback, useEffect, useRef, useState } from "react";
import { LinkProblem, linkResult } from "./link.ts";
import type { Bot, Services } from "./services.ts";
import { recover, sendOnce } from "./pending.ts";
import { ONE } from "./text.ts";

export interface Account {
  address: string;
  wallet: WalletState;
  vaultId: string;
  vault: Vault | null;
  vaultXlm: bigint;
  activity: ActivityEvent[];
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

async function readAccount(
  services: Services,
  address: string,
  selected?: string,
): Promise<Account> {
  const { stellar } = services;
  const vaultId =
    selected ?? localStorage.getItem("peep:vault:" + address) ?? vaultAddress(address);
  const [wallet, vault, bot, session, price] = await Promise.all([
    stellar.wallet(address),
    stellar.findVault(address, vaultId),
    services.bot(),
    services.x.session(),
    stellar.quote(ONE).catch(() => null),
  ]);
  if (!vault && (selected || localStorage.getItem("peep:vault:" + address)))
    throw new Error("Missing vault");
  const [vaultXlm, activity] = vault
    ? await Promise.all([
        stellar.balance(TESTNET.assets.XLM.contract, vaultId),
        // Old events are nice to have; the vault works without them.
        stellar.activity(vaultId).catch(() => null),
      ])
    : [0n, []];
  const readAt = Math.floor(Date.now() / 1000);
  const xHandle = session?.wallet === address ? session.xHandle : null;
  const staleLink =
    !!xHandle && (session?.vault !== vaultId || session.generation !== vault?.generation);
  return {
    address,
    wallet,
    vaultId,
    vault,
    vaultXlm,
    activityUnavailable: activity === null,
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
  const [pendingHash, setPendingHash] = useState<string | null>(null);
  const busy = useRef(false);
  const reading = useRef(0);

  const load = useCallback(
    async (address: string, selected?: string) => {
      const id = ++reading.current;
      try {
        const hash = await recover(services, address);
        if (id !== reading.current) return;
        setPendingHash(null);
        if (hash) {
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
      const next = await readAccount(services, address, selected);
      if (id !== reading.current) return;
      if (selected) localStorage.setItem("peep:vault:" + address, selected);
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
    const sync = async () => {
      try {
        const id = reading.current;
        const address = await services.wallet.restore();
        if (!current || busy.current || id !== reading.current) return;
        if (address) await load(address);
        else {
          ++reading.current;
          setAccount(null);
          setStatus("disconnected");
        }
      } catch (error) {
        if (!current) return;
        setProblem({ error });
        setStatus((previous) => (previous === "restoring" ? "disconnected" : previous));
      }
    };
    void sync();
    // Coming back from the wallet or from X is when things have changed.
    const onFocus = () => void sync();
    window.addEventListener("focus", onFocus);
    return () => {
      current = false;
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

  const connect = () => attempt(async () => load(await services.wallet.connect()));

  const fund = (address: string) =>
    attempt(async () => {
      await services.fund(address);
      await load(address);
    });

  const run = (address: string, action: OwnerAction) =>
    attempt(async () => {
      const hash = await sendOnce(services, address, action, setStage);
      setLastHash(hash);
      try {
        await load(address);
      } catch {
        setAccount(null);
        setStatus("disconnected");
        setProblem({ error: new Error("Reload required") });
      }
    });
  const prove = async (address: string) => {
    setStage("signing");
    await services.x.signIn(address, (message) => services.wallet.signMessage(message, address));
    if ((await services.x.session())?.wallet !== address) throw new LinkProblem("failed");
  };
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
  const logout = (address: string) =>
    attempt(async () => {
      await services.x.logout();
      await load(address);
    });
  const selectVault = (address: string, id: string) => attempt(() => load(address, id));
  const refresh = (address: string) => attempt(() => load(address));

  return {
    status,
    account,
    stage,
    problem,
    lastHash,
    pendingHash,
    connect,
    fund,
    run,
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
