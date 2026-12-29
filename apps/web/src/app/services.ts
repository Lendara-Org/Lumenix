import { transactionId, OwnerClient, TESTNET } from "@peep/stellar";
import { rpc } from "@stellar/stellar-sdk";
import { z } from "zod";
import { liveLink, type XLink } from "./link.ts";
import { varial, type Wallet } from "./wallet.ts";

const botSchema = z.object({
  handle: z.string(),
  operator: z.string().nullable(),
  canLinkX: z.boolean(),
  /** The bot is reading X right now. */
  live: z.boolean(),
  /** This API can keep the names of the people the owner pays. */
  payments: z.boolean().default(false),
  trialUntil: z.number().int().positive().optional(),
});

/** The account the rules will allow to swap. Null when the API has none. */
export type Bot = z.infer<typeof botSchema>;

export interface Services {
  transactionId: (xdr: string) => string;
  exclusive: (key: string, task: () => Promise<string>) => Promise<string>;
  stellar: Pick<
    OwnerClient,
    "reconcile" | "activity" | "balance" | "findVault" | "prepare" | "quote" | "submit" | "wallet"
  >;
  wallet: Wallet;
  x: XLink;
  /** Leaves the page. */
  visit(url: string): void;
  /** Null when the API does not answer. */
  bot(): Promise<Bot | null>;
  /** Asks the testnet faucet for free XLM. */
  fund(address: string): Promise<void>;
}

export class FaucetProblem extends Error {}

export function liveServices(): Services {
  return {
    transactionId,
    exclusive: async (key, task) =>
      await navigator.locks.request(key, { ifAvailable: true }, (lock) => {
        if (!lock) throw new Error("Another tab is signing");
        return task();
      }),
    stellar: new OwnerClient(new rpc.Server(TESTNET.rpcUrl, { timeout: 12000 })),
    wallet: varial,
    x: liveLink,
    visit(url) {
      window.location.assign(url);
    },
    async bot() {
      try {
        return botSchema.parse(
          await (await fetch("/api/bot", { signal: AbortSignal.timeout(5000) })).json(),
        );
      } catch {
        return null;
      }
    },
    async fund(address) {
      const url = `https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`;
      if (!(await fetch(url)).ok) {
        throw new FaucetProblem();
      }
    },
  };
}
