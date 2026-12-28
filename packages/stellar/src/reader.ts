import {
  Account,
  Address,
  Contract,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { TESTNET } from "./testnet.ts";
import { toHex, decodeVault, type Vault } from "./vault.ts";

/** Paid on top of the resource fee, in stroops, to be included under load. */
const INCLUSION_FEE = "10000";
export const MAX_FEE = 1_000_000n;

/** Simulation reached a contract and it refused with this error number. */
export class ContractRefusal extends Error {
  readonly code: number;

  constructor(code: number) {
    super(`Contract error ${String(code)}`);
    this.name = "ContractRefusal";
    this.code = code;
  }
}

type ReaderRpc = Pick<rpc.Server, "getContractData" | "simulateTransaction">;

/** Reads that need no signature, shared by the bot and the dashboard. */
export class StellarReader<Rpc extends ReaderRpc = ReaderRpc> {
  protected readonly rpc: Rpc;

  constructor(server: Rpc) {
    this.rpc = server;
  }

  async readVault(vault: string): Promise<Vault> {
    const key = xdr.ScVal.scvLedgerKeyContractInstance();
    const { val } = await this.rpc.getContractData(vault, key);
    if (
      val.type !== "contractData" ||
      scValToNative(xdr.ScVal.scvAddress(val.contractData.contract)) !== vault
    )
      throw new Error("Wrong contract instance");
    return decodeVault(val);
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

  async #read(contract: string, method: string, args: xdr.ScVal[]): Promise<bigint> {
    // Reads are only simulated, so any well-formed account and sequence will do.
    const account = new Account(TESTNET.assets.AQUA.issuer, "0");
    const simulation = await this.simulate(
      build(account, new Contract(contract).call(method, ...args), 0),
    );
    const value: unknown = simulation.result ? scValToNative(simulation.result.retval) : null;
    if (typeof value !== "bigint") throw new Error(`Unexpected result from ${method}`);
    return value;
  }

  protected async simulate(
    transaction: ReturnType<typeof build>,
  ): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
    const simulation = await this.rpc.simulateTransaction(transaction);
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
export function build(source: Account, operation: xdr.Operation, expiresAt: number) {
  return new TransactionBuilder(source, {
    fee: INCLUSION_FEE,
    networkPassphrase: TESTNET.passphrase,
    timebounds: { minTime: 0, maxTime: expiresAt },
  })
    .addOperation(operation)
    .build();
}

export function transactionId(text: string) {
  const tx = TransactionBuilder.fromXdr(text, TESTNET.passphrase);
  if (BigInt(tx.fee) > MAX_FEE) throw new Error("Fee exceeds safety limit");
  return toHex(tx.hash());
}
export function matchesReceipt(
  hash: string,
  r: rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse,
) {
  return r.txHash === hash && transactionId(r.envelopeXdr.toXdr("base64")) === hash;
}
