import { it, expect, vi } from "vitest";
import { openDatabase } from "../database.ts";
import { OrderStore } from "../orders/store.ts";
import { OrderWorker } from "../orders/worker.ts";
import { FakeNetwork, NOW, VAULT } from "../testing.ts";
import { Trial } from "./trial.ts";
import { XClient } from "./client.ts";
import { MentionStore } from "./store.ts";

function fixture() {
  const db = openDatabase(":memory:");
  const network = new FakeNetwork();
  const now = () => network.time;
  const limits = { now, wallet: "GOWNER", until: NOW + 600 };
  const trial = new Trial(db, limits);
  const orders = new OrderStore(db, now);
  orders.linkVault(limits.wallet, "7", VAULT, 1, "ana");
  const usage = new MentionStore(db, now);
  const authors = ["ana", "bob"];
  const worker = new OrderWorker(orders, network, {
    authors,
    until: limits.until,
    now,
    orderTtlSeconds: 300,
    slippageBps: 100,
    onError: vi.fn(),
  });
  network.held = 100_000_000n;
  if (network.vault.policy) {
    network.vault.policy.maxPerTrade = 30_000_000n;
    network.vault.policy.remainingBudget = 100_000_000n;
  }
  const post = {
    id: "123",
    author_id: "7",
    text: "@peep swap 2 XLM to AQUA",
    created_at: new Date((NOW + 1) * 1000).toISOString(),
  };
  const posts = [post];
  const api = vi.fn<typeof fetch>((input) => {
    if (typeof input !== "string") throw new Error("unexpected request");
    if (input.endsWith("/users/me"))
      return Promise.resolve(Response.json({ data: { id: "5", username: "Peep" } }));
    if (input.includes("/search/recent"))
      return Promise.resolve(Response.json({ data: posts, meta: { result_count: posts.length } }));
    return Promise.resolve(Response.json({ data: { id: "900" } }));
  });
  const transport = trial.transport(api);
  const x = new XClient({ access: () => Promise.resolve("access"), expire: vi.fn() }, transport, {
    id: "5",
    handle: "peep",
    reserve: vi.fn(),
  });
  const runtime = { worker, orders, authors, x, handle: "peep", pollSeconds: 15, accountId: "5" };
  const tick = () => trial.tick(runtime);
  network.time += 20;
  return { trial, orders, limits, api, network, posts, post, usage, tick, db, transport, runtime };
}

it("accepts one exact post, settles once, replies without a link and closes all paid paths", async () => {
  const { trial, api, limits, db, network, posts, post, usage, tick, transport } = fixture();
  posts.push({ ...post, id: "124" });
  await tick();
  expect(network.executed).toHaveLength(1);
  expect(trial.live()).toBe(false);
  expect(usage.used("reply")).toBe(0);
  await tick();
  await tick();
  expect(usage.used("identity")).toBe(1);
  expect(usage.used("read")).toBe(2);
  expect(usage.used("reply")).toBe(1);
  expect(api).toHaveBeenCalledTimes(3);
  expect(api.mock.calls[1]?.[0]).toContain("from%3Aana");
  expect(api.mock.calls[2]?.[1]?.body).toContain("Swapped 2 XLM for 900 AQUA");
  expect(api.mock.calls[2]?.[1]?.body).not.toContain("https:");
  expect(trial.active()).toBe(false);
  await expect(transport("https://api.x.com/2/users/me")).rejects.toThrow();
  expect(() => new Trial(db, limits)).toThrow();
});

it.each([
  { author_id: "8" },
  { text: "@peep swap 3 XLM to AQUA" },
  { edit_history_tweet_ids: ["111", "123"] },
  { created_at: new Date(NOW * 1000).toISOString() },
])("does not process other identities, edits, amounts or old posts %#", async (change) => {
  const { post, tick, network, usage } = fixture();
  Object.assign(post, change);
  await tick();
  expect(network.received).toHaveLength(0);
  expect(usage.used("reply")).toBe(0);
});
it("stops at ten results before handling the first post", async () => {
  const { trial, posts, post, tick, network, usage } = fixture();
  while (posts.length < 10) posts.push({ ...post, id: String(posts.length) });
  await tick();
  expect(usage.used("read")).toBe(10);
  expect(network.received).toHaveLength(0);
  expect(trial.active()).toBe(false);
});
it("charges the identity limit across OAuth and bot transports and refuses a sixth lookup", async () => {
  const { trial, transport, api } = fixture();
  for (let i = 0; i < 5; i++) await transport("https://api.x.com/2/users/me");
  expect(trial.active()).toBe(false);
  await expect(transport("https://api.x.com/2/users/me")).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(5);
});
it.each([
  { earlier: 1, replies: 2 },
  { earlier: 2, replies: 2 },
])("replies at most twice in a day, with $earlier before", async ({ earlier, replies }) => {
  const { tick, usage, trial } = fixture();
  for (let i = 0; i < earlier; i++) usage.reserve("reply", 1, 2);
  usage.reserve("read", 1, 20);
  await tick();
  if (earlier === 2) await expect(tick()).rejects.toThrow(/quota/);
  else await tick();
  expect(usage.used("reply")).toBe(replies);
  expect(trial.active()).toBe(false);
});
it("waits for a linked wallet, expires with no background charges and rejects extended runs", async () => {
  const { trial, orders, tick, network, api, db, limits } = fixture();
  orders.unlinkX(limits.wallet);
  await tick();
  expect(trial.canLink(limits.wallet)).toBe(true);
  expect(trial.canLink("GOTHER")).toBe(false);
  expect(() => new Trial(db, { ...limits, until: network.time + 601 })).toThrow();
  network.time = limits.until;
  await tick();
  expect(api).toHaveBeenCalledOnce();
  expect(trial.active()).toBe(false);
});
it("does not send a second public request after an ambiguous reply", async () => {
  const { trial, tick, api, usage } = fixture();
  await tick();
  api.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(tick()).rejects.toThrow();
  await tick();
  expect(api).toHaveBeenCalledTimes(3);
  expect(trial.active()).toBe(false);
  expect(usage.used("reply")).toBe(1);
});
it("fails closed on a lost page", async () => {
  const { tick, api, usage, trial } = fixture();
  api
    .mockResolvedValueOnce(Response.json({ data: { id: "5", username: "peep" } }))
    .mockRejectedValueOnce(new Error("timeout"));
  await expect(tick()).rejects.toThrow();
  expect(usage.used("read")).toBe(10);
  expect(trial.active()).toBe(false);
});

it("sends one exact payment to an approved recipient and stops on any other", async () => {
  const run = async (text: string) => {
    const { post, tick, orders, network, api, trial } = fixture();
    orders.setPayee("GOWNER", { handle: "bea", address: "GBEA" });
    network.vault.payees = { GBEA: 100_000_000n };
    post.text = text;
    for (let i = 0; i < 3; i++) await tick();
    return { paid: network.paid.length, calls: api.mock.calls, active: trial.active() };
  };
  const good = await run("@peep send 2 XLM to @bea");
  expect(good).toMatchObject({ paid: 1, active: false });
  expect(good.calls[2]?.[1]?.body).toContain("Sent 2 XLM to @bea");
  for (const text of ["@peep send 3 XLM to @bea", "@peep send 2 XLM to @carl"]) {
    const refused = await run(text);
    expect(refused).toMatchObject({ paid: 0, active: false });
    expect(refused.calls).toHaveLength(2);
  }
});
