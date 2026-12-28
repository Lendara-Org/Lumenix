import {
  StrKey,
  Contract,
  Keypair,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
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
}
export type TransactionLookup =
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

  /** Defers signing until the worker holds the database reservation. */
  async prepareSwap(request: SwapRequest): Promise<() => SignedTransaction> {
    const operation = new Contract(request.vault).call(
      "swap",
      nativeToScVal(request.amountIn, { type: "i128" }),
      nativeToScVal(request.minOut, { type: "i128" }),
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
        const value: unknown = found.returnValue ? scValToNative(found.returnValue) : null;
        return {
          status: "confirmed",
          ledger: found.ledger,
          fee: found.resultXdr.feeCharged,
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

export function matchesSwap(
  events: rpc.Api.TransactionEvents,
  expected: ExpectedSwap,
  out: bigint,
) {
  const schema = z.object({
    amount_in: z.bigint(),
    amount_out: z.bigint(),
    nonce: z.bigint(),
    generation: z.number(),
  });
  return events.contractEventsXdr.flat().some((event) => {
    if (!event.contractId || StrKey.encodeContract(event.contractId.value) !== expected.vault)
      return false;
    const { topics, data } = event.body.v0;
    const [name, owner] = topics.map((t): unknown => scValToNative(t));
    const result = schema.safeParse(scValToNative(data));
    if (name !== "swapped" || owner !== expected.owner || !result.success) return false;
    const v = result.data;
    return (
      v.amount_out === out &&
      v.amount_in === expected.amountIn &&
      v.nonce === expected.nonce &&
      v.generation === expected.generation
    );
  });
}
