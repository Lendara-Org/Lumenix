import {
  TESTNET,
  vaultAddress,
  type ActivityEvent,
  type OwnerAction,
  type Vault,
  type WalletState,
} from "@peep/stellar";
import { useCallback, useEffect, useRef, useState } from "react";
import { LinkProblem, linkResult } from "./link.ts";
import type { Bot, Services } from "./services.ts";
import { ONE } from "./text.ts";

export interface Account {
  address: string;
  wallet: WalletState;
  vaultId: string;
  vault: Vault | null;
  vaultXlm: bigint;
  activity: ActivityEvent[];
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

async function readAccount(services: Services, address: string): Promise<Account> {
  const { stellar } = services;
  const vaultId = vaultAddress(address);
  const [wallet, vault, bot, session, price] = await Promise.all([
    stellar.wallet(address),
    stellar.findVault(address),
    services.bot(),
    services.x.session(),
    stellar.quote(ONE).catch(() => null),
  ]);
  const [vaultXlm, activity] = vault
    ? await Promise.all([
        stellar.balance(TESTNET.assets.XLM.contract, vaultId),
        // Old events are nice to have; the vault works without them.
        stellar.activity(vaultId).catch(() => []),
      ])
    : [0n, []];
  const readAt = Math.floor(Date.now() / 1000);
  const xHandle = session?.wallet === address ? session.xHandle : null;
  return { address, wallet, vaultId, vault, vaultXlm, activity, bot, xHandle, price, readAt };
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
  const busy = useRef(false);

  const load = useCallback(
    async (address: string) => {
      setAccount(await readAccount(services, address));
      setStatus("ready");
    },
    [services],
  );

  /** One thing at a time, so a double click never asks for two signatures. */
  const attempt = useCallback(async (task: () => Promise<void>): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    setProblem(null);
    setStage("preparing");
    try {
      await task();
      return true;
    } catch (error) {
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
        const address = await services.wallet.restore();
        if (!current || busy.current) return;
        if (address) await load(address);
        else {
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
      const unsigned = await services.stellar.prepare(address, action);
      setStage("signing");
      const signed = await services.wallet.sign(unsigned, address);
      setStage("confirming");
      setLastHash(await services.stellar.submit(signed));
      await load(address);
    });

  const linkX = (address: string) =>
    attempt(async () => {
      let session = await services.x.session();
      if (session?.wallet !== address) {
        setStage("signing");
        await services.x.signIn(address, (message) =>
          services.wallet.signMessage(message, address),
        );
        session = await services.x.session();
      }
      // It may have been linked before, from another browser.
      if (session?.xHandle) await load(address);
      else services.visit(await services.x.start());
    });

  const unlinkX = (address: string) =>
    attempt(async () => {
      await services.x.unlink();
      await load(address);
    });

  return {
    status,
    account,
    stage,
    problem,
    lastHash,
    connect,
    fund,
    run,
    linkX,
    unlinkX,
    clearProblem: () => {
      setProblem(null);
    },
    dismissHash: () => {
      setLastHash(null);
    },
  };
}
