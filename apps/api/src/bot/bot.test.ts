import { ContractRefusal } from "@peep/stellar";
import { beforeEach, expect, it, vi } from "vitest";
import { openDatabase } from "../database.ts";
import { OrderStore } from "../orders/store.ts";
import { OrderWorker } from "../orders/worker.ts";
import { fakeVault, FakeNetwork, NOW, VAULT } from "../testing.ts";
import { Bot } from "./bot.ts";
import { XRefusal, type MentionQuery, type Post, type XApi } from "./client.ts";
import { MentionStore } from "./store.ts";

const SWAP = "@peep swap 2 XLM to AQUA";
let now: number;
let posts: Post[];
let sent: { to: string; text: string }[];
let queries: MentionQuery[];
let network: FakeNetwork;
let orders: OrderStore;
let mentions: MentionStore;
let worker: OrderWorker;
let bot: Bot;
const onError = vi.fn();
const reply = vi.fn<XApi["reply"]>();
const me = vi.fn<XApi["me"]>();
const search = vi.fn();

function start(dailyMentions = 100) {
  const x: XApi = {
    me,
    reply,
    mentions: async (query) => {
      queries.push(query);
      await search();
      const { after } = query;
      return posts.filter((post) =>
        "id" in after ? Number(post.id) > Number(after.id) : post.postedAt >= after.time,
      );
    },
  };
  return new Bot(
    { x, mentions, orders, quote: (amount) => network.quote(amount) },
    {
      accountId: "1",
      handle: "peep",
      authors: ["ana_dev", "bea"],
      pollSeconds: 15,
      orderTtlSeconds: 300,
      dailyMentions,
      now: () => now,
      onError,
    },
  );
}

beforeEach(() => {
  now = NOW - 1;
  posts = [];
  sent = [];
  queries = [];
  onError.mockReset();
  search.mockReset();
  me.mockReset().mockResolvedValue({ id: "1", handle: "Peep" });
  reply.mockReset().mockImplementation((to, text) => {
    sent.push({ to, text });
    return Promise.resolve(`9${to}`);
  });
  network = new FakeNetwork();
  network.held = 100_000_000n;
  const vault = fakeVault();
  if (vault.policy) {
    network.vault = {
      ...vault,
      policy: { ...vault.policy, maxPerTrade: 30_000_000n, remainingBudget: 100_000_000n },
    };
  }
  const db = openDatabase(":memory:");
  orders = new OrderStore(db, () => now);
  orders.linkVault("GOWNER", "7", VAULT, 1, "ana_dev");
  mentions = new MentionStore(db, () => now);
  worker = new OrderWorker(orders, network, {
    slippageBps: 100,
    orderTtlSeconds: 300,
    now: () => now,
    onError,
  });
  now = NOW;
  bot = start();
});

function post(id: string, text: string, change: Partial<Post> = {}) {
  posts.push({ id, originalId: id, authorId: "7", text, postedAt: now, ...change });
}

/** Moves to the next reading and lets the replies leave. */
async function next() {
  now += 15;
  await bot.tick();
  await bot.tick();
}

it("runs a swap from a post and answers once, when the network confirms it", async () => {
  post("100", SWAP);
  await bot.tick();
  expect(sent).toEqual([]);
  await worker.tick();
  await worker.tick();
  await next();
  await next();
  expect(network.executed).toHaveLength(1);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.to).toBe("100");
  expect(sent[0]?.text).toBe("Swapped 2 XLM for 900 AQUA on Stellar testnet.\nTransaction: hash-0");
});

it("says why the vault blocked a swap", async () => {
  post("100", "@peep swap 8 XLM to AQUA");
  await bot.tick();
  await worker.tick();
  await next();
  expect(sent[0]?.text).toBe(
    "Blocked: 8 XLM. The amount is above the limit per order. Nothing moved.",
  );
  expect(network.received).toEqual([]);
});

it("makes one order of a post that was edited", async () => {
  post("100", SWAP);
  await bot.tick();
  post("101", "@peep swap 3 XLM to AQUA", { originalId: "100" });
  await next();
  expect(orders.nextPending()?.amountIn).toBe(20_000_000n);
  orders.reject(1, "REFUSED");
  expect(orders.nextPending()).toBeUndefined();
});

it("answers quotes, status and mistakes of a linked account", async () => {
  post("100", "@peep quote 2 XLM to AQUA");
  post("101", "@peep status");
  post("102", "@peep buy everything");
  post("103", "@peep swap 2 AQUA to XLM");
  post("104", "@peep swap two XLM to AQUA");
  await next();
  await next();
  await next();
  expect(sent.map(({ text }) => text)).toEqual([
    expect.stringContaining("2 XLM gets about 900 AQUA"),
    "You have no swaps or payments yet.",
    expect.stringContaining("@peep swap 2 XLM to AQUA"),
    expect.stringContaining("only swap XLM to AQUA"),
    expect.stringContaining("could not read the amount"),
  ]);
  expect(sent.some(({ text }) => /https?:|www\./.test(text))).toBe(false);
});

it("invites an account without a vault once and ignores small talk", async () => {
  const unlinked = { authorId: "8" };
  post("100", SWAP, unlinked);
  post("101", SWAP, unlinked);
  post("102", "@peep hello", unlinked);
  post("103", "I like @peep");
  await next();
  await next();
  expect(sent).toHaveLength(1);
  expect(sent[0]?.text).toContain("not linked");
  expect(orders.nextPending()).toBeUndefined();
});

it("reads from the last mention, but never older than an order may be", async () => {
  await bot.tick();
  post("100", "@peep status");
  await next();
  await next();
  now += 400;
  await next();
  expect(queries[0]).toMatchObject({ handle: "peep", authors: ["ana_dev", "bea"] });
  expect(queries.map(({ after }) => after)).toEqual([
    { time: NOW - 300 },
    { time: NOW - 285 },
    { id: "100" },
    { time: now - 300 },
  ]);
});

it("stops reading at the daily limit", async () => {
  bot = start(10);
  post("100", "@peep status");
  await bot.tick();
  await next();
  expect(queries).toHaveLength(1);
  now += 86_400;
  await next();
  expect(queries).toHaveLength(2);
});

it("does not repeat a reply when nobody knows if it left", async () => {
  reply.mockRejectedValueOnce(new Error("Connection reset"));
  post("100", "@peep status");
  await bot.tick();
  now += 120;
  await next();
  expect(reply).toHaveBeenCalledTimes(1);

  post("101", "@peep status");
  await next();
  expect(sent.map(({ to }) => to)).toEqual(["101"]);
});

it("waits as long as X asks and then sends the reply", async () => {
  reply.mockRejectedValueOnce(new XRefusal(429, NOW + 200));
  post("100", "@peep status");
  await bot.tick();
  now = NOW + 199;
  await bot.tick();
  expect(reply).toHaveBeenCalledTimes(1);
  now = NOW + 200;
  await bot.tick();
  expect(sent).toHaveLength(1);
});

it("gives up on a reply that X refuses", async () => {
  reply.mockRejectedValueOnce(new XRefusal(403, null));
  post("100", "@peep status");
  await bot.tick();
  now += 120;
  await next();
  expect(reply).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledWith(expect.any(XRefusal), "reply");
});

it("tries a mention again after a network fault, and not after a refusal", async () => {
  network.offline = true;
  post("100", "@peep quote 2 XLM to AQUA");
  await bot.tick();
  expect(onError).toHaveBeenCalledWith(expect.any(Error), "read");
  network.offline = false;
  now += 60;
  await bot.tick();
  expect(sent).toHaveLength(1);

  vi.spyOn(network, "quote").mockRejectedValueOnce(new ContractRefusal(2006));
  post("101", "@peep quote 9 XLM to AQUA");
  await next();
  expect(sent[1]?.text).toContain("gave no price");
});

it("does nothing with the session of another account", async () => {
  me.mockResolvedValue({ id: "1", handle: "other" });
  post("100", SWAP);
  await bot.tick();
  expect(queries).toEqual([]);
  expect(String(onError.mock.calls[0]?.[0])).toContain("which is other");
});

it("loses a reply that a crash interrupted instead of repeating it", async () => {
  post("100", "@peep status");
  mentions.add(
    { id: "99", originalId: "99", authorId: "7", text: "", postedAt: now },
    { text: "x" },
  );
  mentions.takeReply();
  const stop = new AbortController();
  reply.mockImplementation((to, text) => {
    sent.push({ to, text });
    stop.abort();
    return Promise.resolve("1");
  });
  await bot.run(stop.signal);
  expect(sent.map(({ to }) => to)).toEqual(["100"]);
});

it("blocks queued replies for an unexpected numeric account even with the expected name", async () => {
  mentions.add(
    { id: "4", originalId: "4", authorId: "7", postedAt: now, text: "" },
    { text: "queued" },
  );
  me.mockResolvedValue({ id: "9", handle: "Peep" });
  await bot.tick();
  expect(queries).toHaveLength(0);
  expect(reply).not.toHaveBeenCalled();
});
it("counts edited resources and advances independently of order deduplication", async () => {
  post("100", SWAP);
  await bot.tick();
  post("101", SWAP, { originalId: "100" });
  await next();
  expect(mentions.readToday()).toBe(2);
  expect(mentions.latest()?.id).toBe("101");
  expect(orders.get(2)).toBeUndefined();
});

it.each([
  ["a refusal", new XRefusal(429, null), 0],
  ["an unknown result", new Error("timeout"), 10],
])("keeps reading the same day after %s", async (_, error, counted) => {
  post("100", SWAP);
  search.mockRejectedValueOnce(error);
  await bot.tick();
  expect(onError).toHaveBeenCalledWith(error, "read");
  expect(mentions.readToday()).toBe(counted);
  now += 60;
  await bot.tick();
  expect(orders.get(1)?.sourceId).toBe("100");
  expect(mentions.readToday()).toBe(counted + 1);
});

it("retains a conservative reservation when a page is lost", () => {
  mentions.reserve("read", 10, 10);
  expect(() => mentions.reserve("read", 1, 10)).toThrow(/quota/);
  expect(mentions.readToday()).toBe(10);
  now += 86400;
  expect(mentions.readToday()).toBe(0);
});

it("suppresses a queued financial reply after unlink", async () => {
  post("101", SWAP);
  await bot.tick();
  await worker.tick();
  await worker.tick();
  orders.unlinkX("GOWNER");
  await next();
  expect(sent).toEqual([]);
});

it("sends XLM to an approved account and mentions it only when it is done", async () => {
  orders.setPayee("GOWNER", { handle: "bea", address: "GBEA" });
  network.vault.payees = { GBEA: 30_000_000n };
  post("100", "@peep send 2 XLM to @bea");
  post("101", "@peep send 2 XLM to @carl");
  post("102", "@peep send 3.5 XLM to @bea");
  await bot.tick();
  for (let i = 0; i < 4; i++) await worker.tick();
  await next();
  await next();
  await next();
  expect(network.paid).toHaveLength(1);
  const texts = Object.fromEntries(sent.map(({ to, text }) => [to, text]));
  expect(texts).toEqual({
    100: "Sent 2 XLM to @bea on Stellar testnet.\nTransaction: hash-0",
    101: "You have not approved that account to receive payments from you. Nothing moved.",
    102: "Blocked: 3.5 XLM to bea. The amount is above the limit per order. Nothing moved.",
  });
});
