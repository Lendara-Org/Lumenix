import { beforeEach, describe, expect, it, vi } from "vitest";
import { TESTNET, usdcVaultAddress } from "@peep/stellar";
import { Keypair } from "@stellar/stellar-sdk";
import { openDatabase } from "../database.ts";
import { FakeNetwork, fakeVault, NOW, VAULT } from "../testing.ts";
import { OrderStore } from "./store.ts";
import { OrderWorker } from "./worker.ts";

let network: FakeNetwork;
let store: OrderStore;
let worker: OrderWorker;
const onError = vi.fn();

function newWorker(): OrderWorker {
  const now = () => network.time;
  return new OrderWorker(store, network, { slippageBps: 100, orderTtlSeconds: 300, now, onError });
}

function addOrder(sourceId = "post-1", amountIn = 100n) {
  const userId = store.findAccount("x-1")?.userId ?? 0;
  return store.create({
    source: "x",
    sourceId,
    authorId: "x-1",
    userId,
    vault: VAULT,
    amountIn,
    postedAt: NOW,
  });
}

async function tick(times: number): Promise<void> {
  for (let i = 0; i < times; i++) await worker.tick();
}

beforeEach(() => {
  onError.mockClear();
  network = new FakeNetwork();
  store = new OrderStore(openDatabase(":memory:"), () => network.time);
  store.linkVault("GOWNER", "x-1", VAULT, 1);
  worker = newWorker();
});

describe("a normal order", () => {
  it("is confirmed with the amount the network reported", async () => {
    const { id } = addOrder();
    await tick(2);

    expect(store.get(id)).toMatchObject({
      status: "confirmed",
      quotedOut: 45_000n,
      minOut: 44_550n,
      amountOut: 45_000n,
      fee: 5n,
      ledger: 9,
      error: null,
    });
    expect(network.executed).toEqual([
      expect.objectContaining({ vault: VAULT, amountIn: 100n, minOut: 44_550n, nonce: 0n }),
    ]);
  });

  it("is not reported as confirmed while it is in flight", async () => {
    const { id } = addOrder();
    await tick(1);
    expect(store.get(id)?.status).toBe("submitting");
  });

  it("waits for the previous one to finish", async () => {
    addOrder("post-1");
    const second = addOrder("post-2");
    await tick(2);
    expect(store.get(second.id)?.status).toBe("pending");
    await tick(2);
    expect(store.get(second.id)?.status).toBe("confirmed");
    expect(network.executed.map(({ nonce }) => nonce)).toEqual([0n, 1n]);
  });
});

describe("an order that must not run", () => {
  it.each([
    [13, "NO_TRUSTLINE"],
    [2006, "PRICE_MOVED"],
    [9005, "NO_PERMISSION"],
    [9999, "REFUSED"],
  ])("is rejected when the contract refuses with %i", async (code, error) => {
    network.refusal = code;
    const { id } = addOrder();
    await tick(2);
    expect(store.get(id)).toMatchObject({ status: "rejected", error, txHash: null });
    expect(network.received).toEqual([]);
  });

  it("is rejected without enough balance", async () => {
    network.held = 99n;
    const { id } = addOrder();
    await tick(1);
    expect(store.get(id)).toMatchObject({ status: "rejected", error: "INSUFFICIENT_BALANCE" });
  });

  it("is rejected after a revocation", async () => {
    const { policy } = fakeVault();
    network.vault = fakeVault({ policy: policy && { ...policy, enabled: false } });
    const { id } = addOrder();
    await tick(1);
    expect(store.get(id)).toMatchObject({ status: "rejected", error: "NO_PERMISSION" });
  });

  it("is rejected when the bot comes back too late", async () => {
    const { id } = addOrder();
    network.time = NOW + 295;
    await tick(1);
    expect(store.get(id)).toMatchObject({ status: "rejected", error: "EXPIRED" });
    expect(network.received).toEqual([]);
  });
});

describe("when something breaks", () => {
  it("retries an order that was never signed", async () => {
    const { id } = addOrder();
    network.offline = true;
    await tick(1);
    expect(store.get(id)?.status).toBe("pending");
    expect(onError).toHaveBeenCalledOnce();

    network.offline = false;
    await tick(2);
    expect(store.get(id)?.status).toBe("confirmed");
  });

  it("swaps once when the answer to the submission is lost", async () => {
    network.mode = "include-but-hide-the-answer";
    const { id } = addOrder();
    await tick(1);
    expect(store.get(id)?.status).toBe("submitting");

    // A new worker, as after a crash.
    worker = newWorker();
    await tick(3);
    expect(store.get(id)?.status).toBe("confirmed");
    expect(network.executed).toHaveLength(1);
  });

  it("sends the same transaction again when it was lost", async () => {
    network.mode = "lose";
    const { id } = addOrder();
    await tick(2);
    network.mode = "include";
    await tick(2);
    expect(store.get(id)?.status).toBe("confirmed");
    expect(new Set(network.received).size).toBe(1);
    expect(network.executed).toHaveLength(1);
  });

  it("gives up only once the transaction can no longer be included", async () => {
    network.mode = "lose";
    const { id } = addOrder();
    await tick(1);
    network.time = NOW + 60;
    await tick(1);
    expect(store.get(id)?.status).toBe("submitting");

    network.time = NOW + 61;
    await tick(3);
    expect(store.get(id)).toMatchObject({ status: "failed", error: "NOT_INCLUDED" });
    expect(network.executed).toEqual([]);
  });

  it("says the result is unknown when the network no longer remembers", async () => {
    network.mode = "lose";
    const { id } = addOrder();
    await tick(1);
    network.time = NOW + 864_000;
    network.oldestTime = NOW + 1;
    await tick(2);
    expect(store.get(id)).toMatchObject({ status: "unknown", error: "UNVERIFIED" });
  });

  it("reports a transaction that failed on the network", async () => {
    network.mode = "fail";
    const { id } = addOrder();
    await tick(2);
    expect(store.get(id)).toMatchObject({ status: "failed", error: "EXECUTION_FAILED" });
  });

  it.each([null, 1n])("does not confirm a success that returned %s", async (amountOut) => {
    const { id } = addOrder();
    await tick(1);
    vi.spyOn(network, "findTransaction").mockResolvedValue({
      status: "confirmed",
      ledger: 9,
      fee: 5n,
      amountOut,
    });
    await tick(1);
    expect(store.get(id)?.status).toBe("unknown");
  });

  it("swaps once with two workers running", async () => {
    const orders = [addOrder("post-1"), addOrder("post-2")];
    const other = newWorker();
    for (let i = 0; i < 6; i++) await Promise.all([worker.tick(), other.tick()]);
    for (const { id } of orders) expect(store.get(id)?.status).toBe("confirmed");
    expect(network.executed).toHaveLength(2);
  });
});

it("stops when asked", async () => {
  const stop = new AbortController();
  const running = worker.run(stop.signal);
  stop.abort();
  await expect(running).resolves.toBeUndefined();
});

it.each(["unlink", "relink", "generation", "owner"])(
  "blocks a pending order after %s",
  async (change) => {
    const { id } = addOrder();
    if (change === "generation") network.vault.generation++;
    else if (change === "owner") network.vault.owner = "GOTHER";
    else {
      store.unlinkX("GOWNER");
      if (change === "relink") store.linkVault("GOWNER", "x-1", VAULT, 1);
    }
    await tick(2);
    expect(network.received).toEqual([]);
    expect(store.get(id)?.status).toBe("rejected");
  },
);

it("signs once across competing workers and never resends after unlink", async () => {
  network.mode = "lose";
  const { id } = addOrder();
  const prepare = network.prepareSwap.bind(network);
  const signed = vi.fn();
  vi.spyOn(network, "prepareSwap").mockImplementation(async (request) => {
    const sign = await prepare(request);
    return () => {
      signed();
      return sign();
    };
  });
  await Promise.all([worker.tick(), newWorker().tick()]);
  expect(signed).toHaveBeenCalledOnce();
  store.unlinkX("GOWNER");
  await worker.tick();
  expect(network.received).toHaveLength(1);
  expect(store.get(id)?.status).toBe("submitting");
});
it("does not sign if the account changes during simulation", async () => {
  const { id } = addOrder();
  const sign = vi.fn();
  vi.spyOn(network, "prepareSwap").mockImplementation(() => {
    store.unlinkX("GOWNER");
    return Promise.resolve(sign);
  });
  await worker.tick();
  expect(sign).not.toHaveBeenCalled();
  expect(store.get(id)?.status).toBe("rejected");
});

it("recovers an unverified receipt later without signing or sending again", async () => {
  const { id } = addOrder();
  await tick(1);
  vi.spyOn(network, "findTransaction").mockResolvedValueOnce({
    status: "confirmed",
    ledger: 9,
    fee: 5n,
    amountOut: null,
  });
  await tick(1);
  expect(store.get(id)?.status).toBe("unknown");
  await tick(1);
  expect(store.get(id)).toMatchObject({ status: "confirmed", error: null });
  expect(network.received).toHaveLength(1);
});

it("does not resubmit an envelope when the policy has changed on chain", async () => {
  network.mode = "lose";
  addOrder();
  await tick(1);
  network.vault.generation++;
  await tick(2);
  expect(network.received).toHaveLength(1);
  network.time += 61;
  await tick(1);
  expect(store.inFlight()).toBeUndefined();
});
it("does not let a delayed simulation outlive the policy at signing", async () => {
  const { id } = addOrder();
  if (network.vault.policy) network.vault.policy.validUntil = BigInt(NOW + 10);
  const prepare = network.prepareSwap.bind(network);
  vi.spyOn(network, "prepareSwap").mockImplementation((req) => {
    network.time += 11;
    return prepare(req);
  });
  await tick(2);
  expect(network.received).toHaveLength(0);
  expect(store.get(id)?.error).toBe("POLICY_EXPIRED");
});

it("reconciles a single receipt without authorizing execution of new work", async () => {
  const { id } = addOrder();
  network.mode = "lose";
  await tick(1);
  const other = addOrder("post-2");
  await newWorker().reconcile(id);
  await newWorker().reconcile(other.id);
  expect(network.received).toHaveLength(1);
  network.time += 61;
  await newWorker().reconcile(id);
  expect(store.get(id)?.error).toBe("NOT_INCLUDED");
  expect(store.get(other.id)?.status).toBe("pending");
});

it("executes just the requested order when resuming the CLI", async () => {
  const first = addOrder();
  const second = addOrder("another");
  await worker.tick(second.id);
  await worker.tick(first.id);
  await worker.reconcile(second.id);
  await worker.tick(second.id);
  expect(store.get(second.id)?.status).toBe("confirmed");
  expect(store.get(first.id)?.status).toBe("pending");
  expect(network.received).toHaveLength(1);
});

it("monitors receipts while X is off without starting or resending any order", async () => {
  const first = addOrder();
  network.mode = "lose";
  await worker.tick();
  const pending = addOrder("second");
  await worker.monitor();
  expect(network.received).toHaveLength(1);
  network.time += 61;
  await worker.monitor();
  await worker.monitor();
  expect(store.get(first.id)?.error).toBe("NOT_INCLUDED");
  expect(store.get(pending.id)?.status).toBe("pending");
});
it("does not sign after a bounded session closes during preparation", async () => {
  const order = addOrder();
  const sign = vi.fn();
  vi.spyOn(network, "prepareSwap").mockImplementation(() => {
    network.time += 21;
    return Promise.resolve(sign);
  });
  const scoped = new OrderWorker(store, network, {
    now: () => network.time,
    until: NOW + 20,
    slippageBps: 100,
    orderTtlSeconds: 300,
    onError,
  });
  await scoped.tick(order.id);
  expect(sign).not.toHaveBeenCalled();
  expect(store.get(order.id)?.error).toBe("EXPIRED");
});

describe("a payment", () => {
  function addPayment(sourceId = "pay-1", amountIn = 100n) {
    const userId = store.findAccount("x-1")?.userId ?? 0;
    return store.create({
      source: "x",
      sourceId,
      authorId: "x-1",
      userId,
      vault: VAULT,
      amountIn,
      postedAt: NOW,
      payee: { handle: "bea", address: "GBEA" },
    });
  }

  beforeEach(() => {
    network.vault = fakeVault({ payees: { GBEA: 150n } });
  });

  it("reaches the recipient once, without asking for a price", async () => {
    const quote = vi.spyOn(network, "quote");
    const { id } = addPayment();
    await tick(3);
    expect(store.get(id)).toMatchObject({ status: "confirmed", amountOut: 100n, minOut: 100n });
    expect(network.paid).toEqual([
      expect.objectContaining({ payee: "GBEA", amountIn: 100n, nonce: 0n, generation: 1 }),
    ]);
    expect(network.executed).toEqual([]);
    expect(quote).not.toHaveBeenCalled();
  });

  it.each([
    ["PAYEE_NOT_APPROVED", 100n, () => (network.vault = fakeVault())],
    ["OVER_PAYEE_LIMIT", 151n, () => undefined],
    ["OVER_TRADE_LIMIT", 1_001n, () => undefined],
    ["INSUFFICIENT_BALANCE", 100n, () => (network.held = 99n)],
    ["PAYEE_NOT_APPROVED", 100n, () => (network.refusal = 9017)],
    ["OVER_PAYEE_LIMIT", 100n, () => (network.refusal = 9018)],
  ])("is rejected with %s", async (error, amount, change) => {
    change();
    const { id } = addPayment("pay-1", amount);
    await tick(2);
    expect(store.get(id)).toMatchObject({ status: "rejected", error, txHash: null });
    expect(network.received).toEqual([]);
  });

  it("pays once when the answer to the submission is lost", async () => {
    network.mode = "include-but-hide-the-answer";
    const { id } = addPayment();
    await tick(1);
    worker = newWorker();
    await tick(3);
    expect(store.get(id)?.status).toBe("confirmed");
    expect(network.paid).toHaveLength(1);
  });

  it("is not confirmed when the receipt does not prove it", async () => {
    const { id } = addPayment();
    await tick(1);
    const find = vi
      .spyOn(network, "findTransaction")
      .mockResolvedValue({ status: "confirmed", ledger: 9, fee: 5n, amountOut: null });
    await tick(1);
    expect(find).toHaveBeenCalledWith("hash-0", expect.objectContaining({ payee: "GBEA" }));
    expect(store.get(id)?.status).toBe("unknown");
  });

  it("takes turns with swaps", async () => {
    addOrder();
    addPayment();
    await tick(4);
    expect(network.executed.map(({ nonce }) => nonce)).toEqual([0n]);
    expect(network.paid.map(({ nonce }) => nonce)).toEqual([1n]);
  });
});

describe("a payment in USDC", () => {
  const owner = Keypair.random().publicKey();
  const vault = usdcVaultAddress(owner);
  const { aquarius, assets } = TESTNET;
  const pair = {
    pool: aquarius.usdcPool,
    tokenIn: assets.USDC.contract,
    tokenOut: assets.XLM.contract,
  };
  const add = (payee?: { handle: string; address: string }) =>
    store.create({
      source: "x",
      sourceId: "usdc-1",
      authorId: "x-2",
      userId: store.findAccount("x-2", "USDC")?.userId ?? 0,
      vault,
      amountIn: 100n,
      postedAt: NOW,
      ...(payee && { payee }),
    });
  const bea = { handle: "bea", address: "GBEA" };

  beforeEach(() => {
    store.linkVault(owner, "x-2", vault, 1);
    network.vault = fakeVault({ owner, ...pair, payees: { GBEA: 150n } });
  });

  it("leaves the USDC vault and checks the balance of that token", async () => {
    const balance = vi.spyOn(network, "balance");
    const { id } = add(bea);
    await tick(2);
    expect(store.get(id)).toMatchObject({ status: "confirmed", asset: "USDC", amountOut: 100n });
    expect(network.paid).toEqual([expect.objectContaining({ vault, payee: "GBEA" })]);
    expect(balance).toHaveBeenCalledWith(assets.USDC.contract, vault);
  });

  it("never swaps", async () => {
    const { id } = add();
    await tick(2);
    expect(store.get(id)).toMatchObject({ status: "rejected", error: "VAULT_INVALID" });
    expect(network.received).toEqual([]);
  });

  it("is refused if the vault holds another token or cannot pay", async () => {
    const [, old] = TESTNET.vaultWasmHashes;
    for (const wrong of [
      fakeVault({ owner, payees: { GBEA: 150n } }),
      fakeVault({ owner, ...pair, wasmHash: old }),
      fakeVault({ owner, ...pair, pool: aquarius.pool }),
    ]) {
      network.vault = wrong;
      store = new OrderStore(openDatabase(":memory:"), () => network.time);
      store.linkVault(owner, "x-2", vault, 1);
      worker = newWorker();
      const { id } = add(bea);
      await tick(2);
      expect(store.get(id)).toMatchObject({ status: "rejected", error: "VAULT_INVALID" });
    }
    expect(network.received).toEqual([]);
  });

  it("says when the recipient cannot hold the token", async () => {
    network.refusal = 13;
    const { id } = add(bea);
    await tick(2);
    expect(store.get(id)).toMatchObject({ status: "rejected", error: "PAYEE_NO_TRUSTLINE" });
  });
});
