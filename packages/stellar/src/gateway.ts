import {
  Account,
  Address,
  Contract,
  Keypair,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { z } from "zod";
import { TESTNET } from "./testnet.ts";
import { decodeVault, type Vault } from "./vault.ts";

/** The RPC sends times as strings, whatever the SDK types say. */
const seconds = z.coerce.number().int().positive();

/** Paid on top of the resource fee, in stroops, to be included under load. */
const INCLUSION_FEE = "10000";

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
  prepareSwap(request: SwapRequest): Promise<SignedTransaction>;
  submit(signedXdr: string): Promise<string>;
  findTransaction(hash: string): Promise<TransactionLookup>;
}

/** Simulation reached a contract and it refused with this error number. */
export class ContractRefusal extends Error {
  readonly code: number;

  constructor(code: number) {
    super(`Contract error ${String(code)}`);
    this.name = "ContractRefusal";
    this.code = code;
  }
}

type Rpc = Pick<
  rpc.Server,
  "getAccount" | "getContractData" | "getTransaction" | "sendTransaction" | "simulateTransaction"
>;

export class StellarGateway implements SwapGateway {
  readonly operator: string;
  readonly #keypair: Keypair;
  readonly #rpc: Rpc;

  constructor(operatorSecret: string, server: Rpc) {
    this.#keypair = Keypair.fromSecret(operatorSecret);
    this.operator = this.#keypair.publicKey();
    this.#rpc = server;
  }

  async readVault(vault: string): Promise<Vault> {
    const key = xdr.ScVal.scvLedgerKeyContractInstance();
    return decodeVault((await this.#rpc.getContractData(vault, key)).val);
  }

  async balance(token: string, holder: string): Promise<bigint> {
    return this.#read(token, "balance", [new Address(holder).toScVal()]);
  }

  /** AQUA the pool pays right now for this much XLM. */
  async quote(amountIn: bigint): Promise<bigint> {
    return this.#read(TESTNET.aquarius.pool, "estimate_swap", [
      nativeToScVal(0, { type: "u32" }),
      nativeToScVal(1, { type: "u32" }),
      nativeToScVal(amountIn, { type: "u128" }),
    ]);
  }

  /** Builds, simulates and signs a swap. Nothing is sent. */
  async prepareSwap(request: SwapRequest): Promise<SignedTransaction> {
    const operation = new Contract(request.vault).call(
      "swap",
      nativeToScVal(request.amountIn, { type: "i128" }),
      nativeToScVal(request.minOut, { type: "i128" }),
      nativeToScVal(request.generation, { type: "u32" }),
      nativeToScVal(request.nonce, { type: "u64" }),
      nativeToScVal(request.expiresAt, { type: "u64" }),
    );
    const draft = build(await this.#rpc.getAccount(this.operator), operation, request.expiresAt);
    const simulation = await this.#simulate(draft);
    const transaction = rpc.assembleTransaction(draft, simulation).build();
    transaction.sign(this.#keypair);
    return { hash: Buffer.from(transaction.hash()).toString("hex"), xdr: transaction.toXdr() };
  }

  /**
   * Sends a signed transaction. Sending the same one twice is safe. The answer
   * is only informative: `findTransaction` decides what happened.
   */
  async submit(signedXdr: string): Promise<string> {
    const transaction = TransactionBuilder.fromXdr(signedXdr, TESTNET.passphrase);
    return (await this.#rpc.sendTransaction(transaction)).status;
  }

  async findTransaction(hash: string): Promise<TransactionLookup> {
    const found = await this.#rpc.getTransaction(hash);
    switch (found.status) {
      case rpc.Api.GetTransactionStatus.SUCCESS: {
        const value: unknown = found.returnValue ? scValToNative(found.returnValue) : null;
        return {
          status: "confirmed",
          ledger: found.ledger,
          fee: found.resultXdr.feeCharged,
          amountOut: typeof value === "bigint" ? value : null,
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

  async #read(contract: string, method: string, args: xdr.ScVal[]): Promise<bigint> {
    // Reads are only simulated, so the sequence number does not matter.
    const account = new Account(this.operator, "0");
    const simulation = await this.#simulate(
      build(account, new Contract(contract).call(method, ...args), 0),
    );
    const value: unknown = simulation.result ? scValToNative(simulation.result.retval) : null;
    if (typeof value !== "bigint") throw new Error(`Unexpected result from ${method}`);
    return value;
  }

  async #simulate(
    transaction: ReturnType<typeof build>,
  ): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
    const simulation = await this.#rpc.simulateTransaction(transaction);
    if (rpc.Api.isSimulationError(simulation)) {
      const code = /^HostError: Error\(Contract, #(\d+)\)/.exec(simulation.error)?.[1];
      if (code) throw new ContractRefusal(Number(code));
      throw new Error(`Simulation failed: ${simulation.error.split("\n", 1).join("")}`);
    }
    if (rpc.Api.isSimulationRestore(simulation)) throw new Error("Archived state needs a restore");
    return simulation;
  }
}

/** `expiresAt` 0 means no expiry; only reads use it. */
function build(source: Account, operation: xdr.Operation, expiresAt: number) {
  return new TransactionBuilder(source, {
    fee: INCLUSION_FEE,
    networkPassphrase: TESTNET.passphrase,
    timebounds: { minTime: 0, maxTime: expiresAt },
  })
    .addOperation(operation)
    .build();
}
