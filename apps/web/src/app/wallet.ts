import { TESTNET } from "@peep/stellar";
import * as sdk from "@stellar/varial-sdk";
import { z } from "zod";

export interface Wallet {
  /** Asks for access. Fails with a WalletProblem the user can act on. */
  connect(): Promise<string>;
  /** The address, if the user already gave access before. Never opens the wallet. */
  restore(): Promise<string | null>;
  sign(xdr: string, address: string): Promise<string>;
}

export type WalletProblemKind = "missing" | "network" | "declined" | "failed";

const MESSAGES: Record<WalletProblemKind, string> = {
  missing: "We can’t find the Varial wallet in this browser. Install it and reload this page.",
  network: "Your wallet is on another network. Switch Varial to Testnet and try again.",
  declined: "You canceled it in your wallet. Nothing moved.",
  failed: "Your wallet did not answer. Unlock it and try again.",
};

export class WalletProblem extends Error {
  readonly kind: WalletProblemKind;

  constructor(kind: WalletProblemKind) {
    super(MESSAGES[kind]);
    this.name = "WalletProblem";
    this.kind = kind;
  }
}

const DECLINED = -4;

const failure = z.object({ error: z.object({ code: z.number() }) });

/** The SDK never throws: it returns an error, whose published type is broken. */
function check(response: object): void {
  const { data } = failure.safeParse(response);
  if (data) throw new WalletProblem(data.error.code === DECLINED ? "declined" : "failed");
}

async function requireTestnet(): Promise<void> {
  const network = await sdk.getNetwork();
  check(network);
  if (network.networkPassphrase !== TESTNET.passphrase) throw new WalletProblem("network");
}

/** Varial, the wallet that was called Freighter until October 2026. */
export const varial: Wallet = {
  async connect() {
    if (!(await sdk.isConnected()).isConnected) throw new WalletProblem("missing");
    const access = await sdk.requestAccess();
    check(access);
    const { address } = access;
    if (!address) throw new WalletProblem("failed");
    await requireTestnet();
    return address;
  },

  async restore() {
    if (!(await sdk.isConnected()).isConnected) return null;
    if (!(await sdk.isAllowed()).isAllowed) return null;
    const { address } = await sdk.getAddress();
    return address || null;
  },

  async sign(xdr, address) {
    await requireTestnet();
    const signed = await sdk.signTransaction(xdr, {
      networkPassphrase: TESTNET.passphrase,
      address,
    });
    check(signed);
    if (!signed.signedTxXdr) throw new WalletProblem("failed");
    return signed.signedTxXdr;
  },
};
