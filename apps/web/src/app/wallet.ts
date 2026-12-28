import { TESTNET } from "@peep/stellar";
import * as sdk from "@stellar/varial-sdk";
import { z } from "zod";

export interface Wallet {
  /** Asks for access. Fails with a WalletProblem the user can act on. */
  connect(): Promise<string>;
  /** The address, if the user already gave access before. Never opens the wallet. */
  restore(): Promise<string | null>;
  sign(xdr: string, address: string): Promise<string>;
  /** Signs text, which can never move funds. Returns the signature in base64. */
  signMessage(message: string, address: string): Promise<string>;
}

export type WalletProblemKind = "missing" | "network" | "declined" | "failed";

/** The page turns the kind into words, in the visitor's language. */
export class WalletProblem extends Error {
  readonly kind: WalletProblemKind;

  constructor(kind: WalletProblemKind) {
    super(`Wallet problem: ${kind}`);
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

async function checkSigner(address: string) {
  await requireTestnet();
  const current = await sdk.getAddress();
  check(current);
  if (current.address !== address) throw new WalletProblem("failed");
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
    await requireTestnet();
    const { address } = await sdk.getAddress();
    return address || null;
  },

  async sign(xdr, address) {
    await checkSigner(address);
    const signed = await sdk.signTransaction(xdr, {
      networkPassphrase: TESTNET.passphrase,
      address,
    });
    check(signed);
    if (!signed.signedTxXdr || signed.signerAddress !== address) throw new WalletProblem("failed");
    return signed.signedTxXdr;
  },

  async signMessage(message, address) {
    await checkSigner(address);
    const signed = await sdk.signMessage(message, {
      networkPassphrase: TESTNET.passphrase,
      address,
    });
    check(signed);
    // Older Varial versions return the signature bytes.
    if (signed.signerAddress !== address) throw new WalletProblem("failed");
    if (signed.signedMessage instanceof Uint8Array && signed.signedMessage.byteLength === 64) {
      return btoa(String.fromCharCode(...signed.signedMessage));
    }
    if (typeof signed.signedMessage !== "string" || !signed.signedMessage) {
      throw new WalletProblem("failed");
    }
    return signed.signedMessage;
  },
};
