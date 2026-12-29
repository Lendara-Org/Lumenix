/** Fakes shared by the tests. Nothing outside a test may import this file. */
import {
  ContractRefusal,
  TESTNET,
  type SwapGateway,
  type PaymentRequest,
  type SwapRequest,
  type TransactionLookup,
  type Vault,
} from "@peep/stellar";

export const NOW = 1_800_000_000;
export const OPERATOR = "GOPERATOR";
export const VAULT = "CVAULT";
const RATE = 450n;

export function fakeVault(change: Partial<Vault> = {}): Vault {
  return {
    wasmHash: TESTNET.vaultWasmHashes[0],
    owner: "GOWNER",
    pool: TESTNET.aquarius.pool,
    tokenIn: TESTNET.assets.XLM.contract,
    tokenOut: TESTNET.assets.AQUA.contract,
    generation: 1,
    nextNonce: 0n,
    policy: {
      operator: OPERATOR,
      enabled: true,
      maxPerTrade: 1_000n,
      remainingBudget: 5_000n,
      minRateNum: 400n,
      minRateDen: 1n,
      validUntil: BigInt(NOW + 86_400),
    },
    payees: {},
    ...change,
  };
}

/** A network with one vault. Like the real one, it runs each transaction at most once. */
export class FakeNetwork implements SwapGateway {
  readonly operator = OPERATOR;
  vault = fakeVault();
  held = 10_000n;
  time = NOW;
  oldestTime = NOW - 86_400;
  /** Swaps that moved funds. */
  executed: SwapRequest[] = [];
  /** Payments that moved funds. */
  paid: PaymentRequest[] = [];
  /** Every transaction received, repeated or not. */
  received: string[] = [];
  /** Refusal number returned by the simulation. */
  refusal: number | null = null;
  /** What happens to a transaction that arrives. */
  mode: "include" | "lose" | "fail" | "include-but-hide-the-answer" = "include";
  offline = false;
  #prepared = new Map<string, SwapRequest | PaymentRequest>();
  #results = new Map<string, TransactionLookup>();

  readVault(): Promise<Vault> {
    return this.#answer(() => structuredClone(this.vault));
  }

  balance(): Promise<bigint> {
    return this.#answer(() => this.held);
  }

  quote(amountIn: bigint): Promise<bigint> {
    return this.#answer(() => amountIn * RATE);
  }

  prepareSwap(request: SwapRequest) {
    return this.#prepare(request);
  }

  preparePayment(request: PaymentRequest) {
    return this.#prepare(request);
  }

  #prepare(request: SwapRequest | PaymentRequest) {
    return this.#answer(() => {
      if (this.refusal !== null) throw new ContractRefusal(this.refusal);
      return () => {
        const hash = `hash-${String(this.#prepared.size)}`;
        this.#prepared.set(hash, request);
        return { hash, xdr: hash };
      };
    });
  }

  submit(signedXdr: string): Promise<string> {
    return this.#answer(() => {
      this.received.push(signedXdr);
      const request = this.#prepared.get(signedXdr);
      if (!request) throw new Error("Unknown transaction");
      if (this.mode === "lose" || this.time > request.expiresAt || this.#results.has(signedXdr)) {
        return "ERROR";
      }
      this.#include(signedXdr, request);
      if (this.mode === "include-but-hide-the-answer") throw new Error("Connection reset");
      return "PENDING";
    });
  }

  findTransaction(hash: string): Promise<TransactionLookup> {
    return this.#answer(
      () =>
        this.#results.get(hash) ?? {
          status: "missing",
          oldestTime: this.oldestTime,
          latestTime: this.time,
        },
    );
  }

  #include(hash: string, request: SwapRequest | PaymentRequest): void {
    if (this.mode === "fail" || request.nonce !== this.vault.nextNonce) {
      this.#results.set(hash, { status: "failed", ledger: 9, fee: 5n });
      return;
    }
    this.vault.nextNonce += 1n;
    const isPayment = "payee" in request;
    if (isPayment) this.paid.push(request);
    else this.executed.push(request);
    const amountOut = isPayment ? request.amountIn : request.amountIn * RATE;
    this.#results.set(hash, { status: "confirmed", ledger: 9, fee: 5n, amountOut });
  }

  #answer<T>(work: () => T): Promise<T> {
    return new Promise((resolve) => {
      if (this.offline) throw new Error("Network unreachable");
      resolve(work());
    });
  }
}
