import { setTimeout as sleep } from "node:timers/promises";
import { ContractRefusal, vaultAsset, type SwapGateway } from "@peep/stellar";
import { errorForContractCode, OrderRefusal } from "./errors.ts";
import { checkPayee, checkVault, minimumOutput } from "./plan.ts";
import type { OrderQueue } from "../persistence.ts";
import type { Order } from "./store.ts";

/** How long the network has to include a transaction. */
const INCLUSION_SECONDS = 60;
/** With less time than this left, an order is not worth sending. */
const MIN_SECONDS_LEFT = 10;
const POLL_MS = 2_000;

export interface WorkerOptions {
  until?: number;
  authors?: readonly string[];
  slippageBps: number;
  orderTtlSeconds: number;
  /** Unix seconds. */
  now: () => number;
  onError: (error: unknown, order: Order) => void;
}

/**
 * Runs orders one at a time. The signed transaction is stored before it is
 * sent, so after a crash its hash tells whether the funds moved. An order is
 * signed once: its transaction may be sent again, but never replaced.
 */
export class OrderWorker {
  readonly #store: OrderQueue;
  readonly #gateway: SwapGateway;
  readonly #options: WorkerOptions;
  #nextRecovery = 0;

  constructor(store: OrderQueue, gateway: SwapGateway, options: WorkerOptions) {
    this.#store = store;
    this.#gateway = gateway;
    this.#options = options;
  }

  async run(signal: AbortSignal, mode: "execute" | "monitor" = "execute"): Promise<void> {
    while (!signal.aborted) {
      if (mode === "monitor") await this.monitor();
      else await this.tick();
      await sleep(POLL_MS, undefined, { signal }).catch(() => undefined);
    }
  }

  async monitor() {
    const now = this.#options.now();
    const active = await this.#store.inFlight();
    const order = active ?? (now >= this.#nextRecovery ? await this.#store.unknown() : undefined);
    if (!order) return;
    if (!active) this.#nextRecovery = now + 60;
    try {
      await this.reconcile(order.id);
    } catch (error) {
      this.#options.onError(error, order);
    }
  }

  /** Receipt lookup only. Never prepare or retransmit a transaction. */
  async reconcile(id: number): Promise<void> {
    const order = await this.#store.get(id);
    if (order?.status === "submitting" || order?.status === "unknown")
      await this.#settle(order, false);
  }

  /** Does one step: settle the order in flight or, if there is none, start the next. */
  async tick(onlyId?: number): Promise<void> {
    const selected = onlyId === undefined ? undefined : await this.#store.get(onlyId);
    if (onlyId !== undefined) {
      if (!selected || (selected.status !== "pending" && selected.status !== "submitting")) return;
      if (selected.status === "pending" && (await this.#store.inFlight())) return;
    }
    const inFlight = await this.#store.inFlight();
    const retry =
      !selected && !inFlight && this.#options.now() >= this.#nextRecovery
        ? await this.#store.unknown()
        : undefined;
    if (retry) this.#nextRecovery = this.#options.now() + 60;
    const order = selected ?? inFlight ?? retry ?? (await this.#store.nextPending());
    if (!order) return;
    try {
      await (order.status !== "pending" ? this.#settle(order) : this.#start(order));
    } catch (error) {
      // A network fault: the order keeps its status and the next tick tries again.
      this.#options.onError(error, order);
    }
  }

  async #start(order: Order): Promise<void> {
    try {
      const submission = await this.#prepare(order);
      const signed = await this.#store.startSubmission(order, submission, this.#options.authors);
      if (signed) await this.#gateway.submit(signed.xdr);
    } catch (error) {
      if (error instanceof OrderRefusal) await this.#store.reject(order.id, error.code);
      else if (error instanceof ContractRefusal) {
        const code = errorForContractCode(error.code);
        // The same error of the token: here it is the recipient who cannot hold it.
        const forPayee = code === "NO_TRUSTLINE" && order.payee !== null;
        await this.#store.reject(order.id, forPayee ? "PAYEE_NO_TRUSTLINE" : code);
      } else throw error;
    }
  }

  async #prepare(order: Order) {
    const { now, orderTtlSeconds, slippageBps } = this.#options;
    const time = now();
    const deadline = Math.min(order.postedAt + orderTtlSeconds, this.#options.until ?? Infinity);
    if (deadline - time < MIN_SECONDS_LEFT) throw new OrderRefusal("EXPIRED");

    if (!order.owner || !(await this.#store.authorized(order, this.#options.authors)))
      throw new OrderRefusal("NO_PERMISSION");
    const vault = await this.#gateway.readVault(order.vault);
    const policy = checkVault(vault, order.amountIn, this.#gateway.operator, time, order.owner);
    if (vault.generation !== order.generation) throw new OrderRefusal("NO_PERMISSION");
    const { amountIn, payee, asset } = order;
    if (vaultAsset(vault) !== asset || (payee === null && asset !== "XLM"))
      throw new OrderRefusal("VAULT_INVALID");
    if (payee !== null) checkPayee(vault, payee, amountIn);
    // A payment has no price: the recipient gets exactly what leaves the vault.
    const [quotedOut, balance] = await Promise.all([
      payee === null ? this.#gateway.quote(amountIn) : amountIn,
      this.#gateway.balance(vault.tokenIn, order.vault),
    ]);
    if (balance < amountIn) throw new OrderRefusal("INSUFFICIENT_BALANCE");

    const request = {
      vault: order.vault,
      amountIn,
      minOut: payee === null ? minimumOutput(amountIn, quotedOut, policy, slippageBps) : amountIn,
      generation: vault.generation,
      nonce: vault.nextNonce,
      expiresAt: Math.min(time + INCLUSION_SECONDS, deadline, Number(policy.validUntil)),
    };
    const sign = await (payee === null
      ? this.#gateway.prepareSwap(request)
      : this.#gateway.preparePayment({ ...request, payee }));
    if (BigInt(now()) > policy.validUntil) throw new OrderRefusal("POLICY_EXPIRED");
    if (now() >= request.expiresAt) throw new OrderRefusal("EXPIRED");
    return { ...request, sign, quotedOut };
  }

  async #settle(order: Order, allowSubmit = true): Promise<void> {
    const { txHash, txXdr, txExpiresAt, submittedAt, minOut } = order;
    if (!txHash || !txXdr || !txExpiresAt || !submittedAt || !minOut) {
      throw new Error("An order in flight has no transaction");
    }
    const { owner, vault, amountIn, generation, nonce } = order;
    if (!owner || generation === null || nonce === null) {
      await this.#store.markUnknown(order.id);
      return;
    }
    const found = await this.#gateway.findTransaction(txHash, {
      owner,
      vault,
      amountIn,
      generation,
      nonce,
      payee: order.payee,
    });
    switch (found.status) {
      case "confirmed": {
        const { amountOut, fee, ledger } = found;
        if (amountOut === null || amountOut < minOut) await this.#store.markUnknown(order.id);
        else await this.#store.confirm(order.id, { amountOut, fee, ledger });
        return;
      }
      case "failed":
        await this.#store.fail(order.id, "EXECUTION_FAILED");
        return;
      case "missing":
        if (order.status === "unknown") return;
        if (found.latestTime <= txExpiresAt) {
          if (!allowSubmit || !(await this.#store.authorized(order, this.#options.authors))) return;
          const current = await this.#gateway.readVault(vault);
          const now = this.#options.now();
          if (current.generation !== generation || current.nextNonce !== nonce || now > txExpiresAt)
            return;
          try {
            checkVault(current, amountIn, this.#gateway.operator, now, owner);
          } catch (error) {
            if (error instanceof OrderRefusal) return;
            throw error;
          }
          if (await this.#store.authorized(order, this.#options.authors))
            await this.#gateway.submit(txXdr);
        } else if (found.oldestTime > submittedAt) {
          // The RPC no longer covers that time, so it cannot say what happened.
          await this.#store.markUnknown(order.id);
        } else {
          await this.#store.fail(order.id, "NOT_INCLUDED");
        }
    }
  }
}
