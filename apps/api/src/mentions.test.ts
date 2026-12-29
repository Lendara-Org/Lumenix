import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { usdcVaultAddress } from "@peep/stellar";
import { Keypair } from "@stellar/stellar-sdk";
import { openDatabase } from "./database.ts";
import { handleMention, type Mention } from "./mentions.ts";
import { OrderStore, XAccountTaken } from "./orders/store.ts";
import { FakeNetwork, NOW, VAULT } from "./testing.ts";

const network = new FakeNetwork();
let store: OrderStore;

function mention(text: string, change: Partial<Mention> = {}) {
  return handleMention(
    { source: "x", sourceId: "post-1", authorId: "x-1", text, postedAt: NOW + 1, ...change },
    { store, quote: (amountIn) => network.quote(amountIn), handle: "peep" },
  );
}

beforeEach(() => {
  store = new OrderStore(openDatabase(":memory:"), () => NOW);
  store.linkVault("GOWNER", "x-1", VAULT, 1);
});

describe("handleMention", () => {
  it("creates one order per post", async () => {
    const first = await mention("@peep swap 2 XLM to AQUA");
    const again = await mention("@peep swap 2 XLM to AQUA");
    expect(first).toMatchObject({
      kind: "order",
      order: { status: "pending", amountIn: 20_000_000n, vault: VAULT },
    });
    expect(again).toEqual(first);
  });

  it("answers a quote without an account or an order", async () => {
    await expect(mention("@peep quote 2 XLM to AQUA", { authorId: "stranger" })).resolves.toEqual({
      kind: "quote",
      amountIn: 20_000_000n,
      amountOut: 9_000_000_000n,
    });
    expect(store.nextPending()).toBeUndefined();
  });

  it("reports the last order of the author", async () => {
    await expect(mention("@peep status")).resolves.toEqual({
      kind: "status",
      order: undefined,
    });
    await mention("@peep swap 2 XLM to AQUA");
    await expect(mention("@peep status")).resolves.toMatchObject({
      order: { sourceId: "post-1" },
    });
  });

  it.each([
    ["NOT_LINKED", "swap 2 XLM to AQUA", { authorId: "stranger" }],
    ["NOT_LINKED", "status", { authorId: "stranger" }],
    ["POSTED_BEFORE_LINKING", "swap 2 XLM to AQUA", { postedAt: NOW - 1 }],
    ["UNKNOWN_ASSET", "swap 2 AQUA to XLM", {}],
    ["UNKNOWN_COMMAND", "withdraw 2 XLM", {}],
    ["PAYEE_UNKNOWN", "send 2 XLM to @bea", {}],
    ["UNKNOWN_ASSET", "send 2 AQUA to @bea", {}],
    ["NOT_LINKED", "send 2 XLM to @bea", { authorId: "stranger" }],
    ["POSTED_BEFORE_LINKING", "send 2 XLM to @bea", { postedAt: NOW - 1 }],
  ])("refuses with %s: %s", async (reason, command, change) => {
    await expect(mention(`@peep ${command}`, change)).resolves.toEqual({
      kind: "refused",
      reason,
    });
    expect(store.nextPending()).toBeUndefined();
  });
});

describe("payments", () => {
  const send = "@peep send 2 XLM to @Bea";

  it("takes the address from the owner's own list, never from another owner's", async () => {
    store.linkVault("GOTHER", "x-2", "COTHER", 1);
    store.setPayee("GOTHER", { handle: "bea", address: "GWRONG" });
    await expect(mention(send)).resolves.toEqual({ kind: "refused", reason: "PAYEE_UNKNOWN" });

    store.setPayee("GOWNER", { handle: "Bea", address: "GBEA" });
    await expect(mention(send)).resolves.toMatchObject({
      order: { amountIn: 20_000_000n, payee: "GBEA", payeeHandle: "bea", vault: VAULT },
    });
  });

  it("keeps the address an order was made with", async () => {
    store.setPayee("GOWNER", { handle: "bea", address: "GBEA" });
    await mention(send);
    store.setPayee("GOWNER", { handle: "bea", address: "GNEW" });
    await expect(mention(send)).resolves.toMatchObject({ order: { payee: "GBEA" } });
    await expect(mention(send, { sourceId: "post-2" })).resolves.toMatchObject({
      order: { payee: "GNEW" },
    });
  });

  it("does not reuse a demo id for another address", async () => {
    const demo = { source: "demo" as const, sourceId: "sample" };
    store.setPayee("GOWNER", { handle: "bea", address: "GBEA" });
    await mention(send, demo);
    store.setPayee("GOWNER", { handle: "bea", address: "GNEW" });
    await expect(mention(send, demo)).rejects.toThrow(/intent/);
    await expect(mention("@peep swap 2 XLM to AQUA", demo)).rejects.toThrow(/intent/);
  });
});

it("keeps the names an owner saved before linking an X account", async () => {
  store.setPayee("GNEW", { handle: "Bea", address: "GBEA" });
  expect(store.payees("GNEW")).toEqual([{ handle: "bea", address: "GBEA" }]);
  expect(store.payees("GOWNER")).toEqual([]);
  store.linkVault("GNEW", "x-9", "CNEW", 1);
  await expect(mention("@peep send 1 XLM to bea", { authorId: "x-9" })).resolves.toMatchObject({
    order: { payee: "GBEA", vault: "CNEW" },
  });
});

describe("linkVault", () => {
  it("refuses an X account that belongs to another wallet", () => {
    expect(() => {
      store.linkVault("GOTHER", "x-1", "COTHER", 1);
    }).toThrow(XAccountTaken);
    expect(store.findAccount("x-1")?.vault).toBe(VAULT);
  });

  it("moves to a new vault", () => {
    store.linkVault("GOWNER", "x-1", "CNEW", 1);
    expect(store.findAccount("x-1")?.vault).toBe("CNEW");
  });
});

it("ignores posts made before the X account was linked", async () => {
  let now = NOW;
  store = new OrderStore(openDatabase(":memory:"), () => now);
  store.linkVault("GOWNER", "x-1", VAULT, 1);
  now = NOW + 100;
  store.linkVault("GOWNER", "x-1", VAULT, 1);
  expect(store.findAccount("x-1")?.linkedAt).toBe(NOW);

  store.linkVault("GOWNER", "x-2", VAULT, 1);
  expect(store.findAccount("x-1")).toBeUndefined();
  await expect(
    mention("@peep swap 2 XLM to AQUA", { authorId: "x-2", postedAt: NOW + 50 }),
  ).resolves.toEqual({ kind: "refused", reason: "POSTED_BEFORE_LINKING" });

  store.unlinkX("GOWNER");
  await expect(mention("@peep status", { authorId: "x-2" })).resolves.toEqual({
    kind: "refused",
    reason: "NOT_LINKED",
  });
});

it("keeps orders after a restart", async () => {
  const folder = mkdtempSync(join(tmpdir(), "peep-"));
  try {
    const path = join(folder, "data", "test.db");
    const db = openDatabase(path);
    for (const file of [path, `${path}-wal`]) expect(statSync(file).mode & 0o777).toBe(0o600);
    store = new OrderStore(db, () => NOW);
    store.linkVault("GOWNER", "x-1", VAULT, 1);
    await mention("@peep swap 2 XLM to AQUA");
    db.close();

    const reopened = openDatabase(path);
    expect(new OrderStore(reopened, () => NOW).nextPending()?.sourceId).toBe("post-1");
    reopened.close();
  } finally {
    rmSync(folder, { recursive: true });
  }
});

it("refuses a newer database without rewriting its version", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const dir = mkdtempSync(join(tmpdir(), "peep-schema-"));
  const file = join(dir, "schema.db");
  try {
    const db = new DatabaseSync(file);
    db.exec("PRAGMA user_version=999");
    db.close();
    expect(() => openDatabase(file)).toThrow(/newer/);
    const raw = new DatabaseSync(file);
    expect(raw.prepare("PRAGMA user_version").get()?.user_version).toBe(999);
    raw.close();
  } finally {
    rmSync(dir, { recursive: true });
  }
});

it("takes a process lock before using an operator and rejects the wrong network", async () => {
  const { reserveOperator, requireTestnet } = await import("./runtime.ts");
  const folder = mkdtempSync(join(tmpdir(), "peep-lock-"));
  const path = join(folder, "lock");
  try {
    const lock = reserveOperator(path);
    expect(() => reserveOperator(path)).toThrow(/Another/);
    lock.close();
    reserveOperator(path).close();
    await expect(
      requireTestnet({
        getNetwork: () =>
          Promise.resolve({ passphrase: "other", protocolVersion: "30", friendbotUrl: "" }),
      }),
    ).rejects.toThrow(/network/);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

it("keeps status private across a change of X account", async () => {
  await mention("@peep swap 2 XLM to AQUA");
  store.linkVault("GOWNER", "x-2", VAULT, 1);
  await expect(mention("@peep status", { authorId: "x-2" })).resolves.toEqual({
    kind: "status",
    order: undefined,
  });
});
it("reconciles a restored SQLite snapshot without a second signature", async () => {
  const { backup } = await import("node:sqlite");
  const { OrderWorker } = await import("./orders/worker.ts");
  const dir = mkdtempSync(join(tmpdir(), "peep-copy-"));
  const db = openDatabase(join(dir, "primary.db"));
  try {
    const now = () => NOW;
    const rpc = new FakeNetwork();
    const settings = {
      now,
      slippageBps: 100,
      orderTtlSeconds: 300,
      onError: (e: unknown) => {
        throw e;
      },
    };
    store = new OrderStore(db, now);
    store.linkVault("GOWNER", "x-1", VAULT, 1);
    await mention("@peep swap 0.00001 XLM to AQUA");
    await new OrderWorker(store, rpc, settings).tick();
    const hash = store.inFlight()?.txHash;
    expect(hash).toBeTruthy();
    const file = join(dir, "snapshot.db");
    await backup(db, file);
    const copy = openDatabase(file);
    try {
      expect(copy.prepare("PRAGMA integrity_check").get()?.integrity_check).toBe("ok");
      expect(copy.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
      const recovered = new OrderStore(copy, now);
      const order = recovered.inFlight();
      expect(order?.txHash).toBe(hash);
      await new OrderWorker(recovered, rpc, settings).tick();
      expect(recovered.get(order?.id ?? 0)?.status).toBe("confirmed");
      expect(rpc.received).toHaveLength(1);
    } finally {
      copy.close();
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true });
  }
});

it("never reuses a demo request id for a different amount or wallet", async () => {
  const req = { source: "demo" as const, sourceId: "sample", text: "@peep swap 1 XLM to AQUA" };
  const first = await mention(req.text, req);
  expect(await mention(req.text, req)).toEqual(first);
  expect(store.unfinishedDemo(VAULT)).toEqual(store.demo(VAULT, "sample"));
  expect(store.demo(VAULT)?.sourceId).toBe("sample");
  expect(store.demo("COTHER", "sample")).toBeUndefined();
  expect(store.demoRequest("sample")?.vault).toBe(VAULT);
  await expect(
    mention("@peep swap 2 XLM to AQUA", { source: "demo", sourceId: "sample" }),
  ).rejects.toThrow(/intent/);
  store.linkVault("GSECOND", "x-2", "COTHER", 1);
  await expect(mention(req.text, { ...req, authorId: "x-2" })).rejects.toThrow(/intent/);
  expect(store.get(2)).toBeUndefined();
});

describe("a USDC vault", () => {
  const wallet = Keypair.random().publicKey();
  const usdcVault = usdcVaultAddress(wallet);
  const from = (text: string, sourceId = "u1") => mention(text, { authorId: "x-2", sourceId });

  beforeEach(() => {
    store.linkVault(wallet, "x-2", usdcVault, 4);
    store.setPayee(wallet, { handle: "bea", address: "GBEA" });
  });

  it("sends USDC only from the USDC vault, and XLM only from the other", async () => {
    await expect(from("@peep send 2 USDC to @bea")).resolves.toMatchObject({
      kind: "order",
      order: { vault: usdcVault, asset: "USDC", generation: 4, payee: "GBEA" },
    });
    await expect(from("@peep send 2 XLM to @bea", "u2")).resolves.toEqual({
      kind: "refused",
      reason: "NOT_LINKED",
    });
    store.linkVault(wallet, "x-2", "CXLM", 1);
    await expect(from("@peep send 2 XLM to @bea", "u3")).resolves.toMatchObject({
      order: { vault: "CXLM", asset: "XLM", generation: 1 },
    });
  });

  it("is not used for swaps, unknown people or someone without one", async () => {
    await expect(from("@peep swap 2 USDC to XLM")).resolves.toMatchObject({
      reason: "UNKNOWN_ASSET",
    });
    await expect(from("@peep swap 2 XLM to USDC")).resolves.toMatchObject({
      reason: "UNKNOWN_ASSET",
    });
    await expect(from("@peep send 2 USDC to @eve")).resolves.toMatchObject({
      reason: "PAYEE_UNKNOWN",
    });
    await expect(mention("@peep send 2 USDC to @bea")).resolves.toMatchObject({
      reason: "NOT_LINKED",
    });
  });

  it("reports its last payment to someone with no other vault", async () => {
    await from("@peep send 2 USDC to @bea");
    await expect(from("@peep status", "u2")).resolves.toMatchObject({
      kind: "status",
      order: { asset: "USDC" },
    });
  });

  it("keeps the orders of one vault when the other is linked again", async () => {
    store.linkVault(wallet, "x-2", "CXLM", 1);
    await from("@peep send 2 USDC to @bea");
    await from("@peep send 2 XLM to @bea", "u2");
    store.linkVault(wallet, "x-2", "CXLM", 2);
    expect(store.demo(usdcVault)).toBeUndefined();
    expect(store.get(1)?.status).toBe("pending");
    expect(store.get(2)?.status).toBe("rejected");
  });

  it("is closed to a new X account and by unlinking", async () => {
    store.linkVault(wallet, "x-2", "CXLM", 1);
    await from("@peep send 2 USDC to @bea");
    store.linkVault(wallet, "x-3", "CXLM", 1);
    expect(store.get(1)?.status).toBe("rejected");
    expect(store.findAccount("x-3", "USDC")).toBeUndefined();
    expect(store.findAccount("x-3")?.vault).toBe("CXLM");
    store.linkVault(wallet, "x-3", usdcVault, 4);
    store.unlinkX(wallet);
    expect(store.findAccount("x-3")).toBeUndefined();
    expect(store.findAccount("x-3", "USDC")).toBeUndefined();
  });
});
