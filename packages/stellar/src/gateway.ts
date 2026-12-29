import {
  Address,
  StrKey,
  Contract,
  Keypair,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import { z } from "zod";
import { MAX_FEE, matchesReceipt, build, StellarReader } from "./reader.ts";
import { TESTNET } from "./testnet.ts";
import type { Vault } from "./vault.ts";

/** The RPC sends times as strings, whatever the SDK types say. */
const seconds = z.coerce.number().int().positive();

export interface SwapRequest {
  vault: string;
  amountIn: bigint;
  minOut: bigint;
  generation: number;
  nonce: bigint;
  /** Unix seconds after which neither the network nor the vault accepts it. */
  expiresAt: number;
}

/** Sends the vault's XLM to a recipient its owner approved. */
export type PaymentRequest = Omit<SwapRequest, "minOut"> & { payee: string };

export interface SignedTransaction {
  hash: string;
  xdr: string;
}

export interface ExpectedSwap {
  vault: string;
  owner: string;
  amountIn: bigint;
  generation: number;
  nonce: bigint;
  /** Address of the recipient, or null for a swap. */
  payee: string | null;
}
export type TransactionLookup =
  /** `amountOut` is what was bought or paid, or null if the receipt does not prove it. */
  | { status: "confirmed"; ledger: number; fee: bigint; amountOut: bigint | null }
  | { status: "failed"; ledger: number; fee: bigint }
  /** Unknown to the RPC, which covers from `oldestTime` to `latestTime`. */
  | { status: "missing"; oldestTime: number; latestTime: number };

/** What the order worker needs from the network. */
export interface SwapGateway {
  readonly operator: string;
  readVault(vault: string): Promise<Vault>;
  balance(token: string, holder: string): Promise<bigint>;
  quote(amountIn: bigint): Promise<bigint>;
  prepareSwap(request: SwapRequest): Promise<() => SignedTransaction>;
  preparePayment(request: PaymentRequest): Promise<() => SignedTransaction>;
  submit(signedXdr: string): Promise<string>;
  findTransaction(hash: string, expected: ExpectedSwap): Promise<TransactionLookup>;
}

type Rpc = Pick<
  rpc.Server,
  "getAccount" | "getContractData" | "getTransaction" | "sendTransaction" | "simulateTransaction"
>;

export class StellarGateway extends StellarReader<Rpc> implements SwapGateway {
  readonly operator: string;
  readonly #keypair: Keypair;

  constructor(operatorSecret: string, server: Rpc) {
    super(server);
    this.#keypair = Keypair.fromSecret(operatorSecret);
    this.operator = this.#keypair.publicKey();
  }

  prepareSwap(request: SwapRequest): Promise<() => SignedTransaction> {
    return this.#prepare(request, "swap", [
      nativeToScVal(request.amountIn, { type: "i128" }),
      nativeToScVal(request.minOut, { type: "i128" }),
    ]);
  }

  preparePayment(request: PaymentRequest): Promise<() => SignedTransaction> {
    return this.#prepare(request, "pay", [
      new Address(request.payee).toScVal(),
      nativeToScVal(request.amountIn, { type: "i128" }),
    ]);
  }

  /** Defers signing until the worker holds the database reservation. */
  async #prepare(
    request: Omit<SwapRequest, "minOut">,
    method: "swap" | "pay",
    args: xdr.ScVal[],
  ): Promise<() => SignedTransaction> {
    const operation = new Contract(request.vault).call(
      method,
      ...args,
      nativeToScVal(request.generation, { type: "u32" }),
      nativeToScVal(request.nonce, { type: "u64" }),
      nativeToScVal(request.expiresAt, { type: "u64" }),
    );
    const draft = build(await this.rpc.getAccount(this.operator), operation, request.expiresAt);
    const simulation = await this.simulate(draft);
    const transaction = rpc.assembleTransaction(draft, simulation).build();
    if (BigInt(transaction.fee) > MAX_FEE) throw new Error("Fee exceeds safety limit");
    return () => {
      transaction.sign(this.#keypair);
      return { hash: Buffer.from(transaction.hash()).toString("hex"), xdr: transaction.toXdr() };
    };
  }

  /**
   * Sends a signed transaction. Sending the same one twice is safe. The answer
   * is only informative: `findTransaction` decides what happened.
   */
  async submit(signedXdr: string): Promise<string> {
    const transaction = TransactionBuilder.fromXdr(signedXdr, TESTNET.passphrase);
    return (await this.rpc.sendTransaction(transaction)).status;
  }

  async findTransaction(hash: string, expected: ExpectedSwap): Promise<TransactionLookup> {
    const found = await this.rpc.getTransaction(hash);
    if (found.status !== rpc.Api.GetTransactionStatus.NOT_FOUND && !matchesReceipt(hash, found))
      throw new Error("Mismatched transaction receipt");
    switch (found.status) {
      case rpc.Api.GetTransactionStatus.SUCCESS: {
        const { ledger } = found;
        const fee = found.resultXdr.feeCharged;
        if (expected.payee !== null) {
          const paid = matchesPayment(found.events, expected, expected.payee);
          return { status: "confirmed", ledger, fee, amountOut: paid ? expected.amountIn : null };
        }
        const value: unknown = found.returnValue ? scValToNative(found.returnValue) : null;
        return {
          status: "confirmed",
          ledger,
          fee,
          amountOut:
            typeof value === "bigint" && matchesSwap(found.events, expected, value) ? value : null,
        };
      }
      case rpc.Api.GetTransactionStatus.FAILED:
        return { status: "failed", ledger: found.ledger, fee: found.resultXdr.feeCharged };
      case rpc.Api.GetTransactionStatus.NOT_FOUND:
        return {
          status: "missing",
          oldestTime: seconds.parse(found.oldestLedgerCloseTime),
          latestTime: seconds.parse(found.latestLedgerCloseTime),
        };
    }
  }
}

/** Events with this name that the expected vault itself emitted. */
function vaultEvents(events: rpc.Api.TransactionEvents, vault: string, name: string) {
  return events.contractEventsXdr.flat().flatMap((event) => {
    if (!event.contractId || StrKey.encodeContract(event.contractId.value) !== vault) return [];
    const { topics, data } = event.body.v0;
    const [found, owner, payee] = topics.map((t): unknown => scValToNative(t));
    return found === name ? [{ owner, payee, data: scValToNative(data) as unknown }] : [];
  });
}

const orderFields = { nonce: z.bigint(), generation: z.number() };
const swapped = z.object({ amount_in: z.bigint(), amount_out: z.bigint(), ...orderFields });
const paid = z.object({ amount: z.bigint(), ...orderFields });

export function matchesSwap(
  events: rpc.Api.TransactionEvents,
  expected: ExpectedSwap,
  out: bigint,
) {
  return vaultEvents(events, expected.vault, "swapped").some(({ owner, data }) => {
    const result = swapped.safeParse(data);
    return (
      result.success &&
      owner === expected.owner &&
      result.data.amount_out === out &&
      result.data.amount_in === expected.amountIn &&
      result.data.nonce === expected.nonce &&
      result.data.generation === expected.generation
    );
  });
}

function matchesPayment(events: rpc.Api.TransactionEvents, expected: ExpectedSwap, to: string) {
  return vaultEvents(events, expected.vault, "paid").some(({ owner, payee, data }) => {
    const result = paid.safeParse(data);
    return (
      result.success &&
      owner === expected.owner &&
      payee === to &&
      result.data.amount === expected.amountIn &&
      result.data.nonce === expected.nonce &&
      result.data.generation === expected.generation
    );
  });
}
