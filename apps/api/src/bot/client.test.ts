import { beforeEach, expect, it, vi } from "vitest";
import { openDatabase } from "../database.ts";
import { NOW } from "../testing.ts";
import { XClient } from "./client.ts";
import { orderReply } from "./replies.ts";
import { XTokens } from "./tokens.ts";

const APP = { clientId: "client", clientSecret: "app-secret" };
const api = vi.fn<typeof fetch>();
let now: number;
let db: ReturnType<typeof openDatabase>;
let issued: number;

function tokenAnswer() {
  issued += 1;
  const n = String(issued);
  return Response.json({ access_token: `a${n}`, refresh_token: `r${n}`, expires_in: 7200 });
}

const calls = () => api.mock.calls.map(([url]) => url as string);
const refreshes = () =>
  api.mock.calls
    .filter(([url]) => (url as string).endsWith("/token"))
    .map(([, init]) => new URLSearchParams(init?.body as string).get("refresh_token"));

/** Answers token requests by itself and the rest from this list. */
function answers(...list: Response[]) {
  api.mockImplementation((url) =>
    Promise.resolve(
      (url as string).endsWith("/token") ? tokenAnswer() : (list.shift() ?? Response.error()),
    ),
  );
}

const tokens = (seed = "seed") => new XTokens(db, APP, seed, () => now, api);
const client = () => new XClient(tokens(), api);

beforeEach(() => {
  now = NOW;
  issued = 0;
  api.mockReset();
  db = openDatabase(":memory:");
});

it("renews the session when it ends and survives a restart", async () => {
  answers();
  expect(await tokens().access()).toBe("a1");
  expect(await tokens().access()).toBe("a1");
  now += 7200;
  expect(await tokens().access()).toBe("a2");
  expect(await tokens("new seed").access()).toBe("a3");
  expect(refreshes()).toEqual(["seed", "r1", "new seed"]);
});

it("does not reveal the token when X refuses it", async () => {
  api.mockResolvedValue(new Response("seed", { status: 400 }));
  await expect(tokens().access()).rejects.toThrow("X refused the bot's token: 400");
});

const FROM = { handle: "peep", authors: ["ana_dev", "bea"] };

it("asks X only for posts by the allowed accounts, and for none without a list", async () => {
  answers(Response.json({ meta: {} }));
  await client().mentions({ ...FROM, after: { id: "5" }, limit: 10 });
  const url = new URL(calls().at(-1) ?? "");
  expect(url.pathname).toBe("/2/tweets/search/recent");
  expect(url.searchParams.get("query")).toBe("@peep (from:ana_dev OR from:bea) -is:retweet");

  api.mockClear();
  const none = { ...FROM, authors: [], after: { id: "5" }, limit: 10 };
  await expect(client().mentions(none)).resolves.toEqual([]);
  expect(api).not.toHaveBeenCalled();
});

it("reads every page, oldest first", async () => {
  const at = "2026-12-27T19:00:00.000Z";
  const raw = (id: string) => ({ id, text: "hi", author_id: "7", created_at: at });
  answers(
    Response.json({
      data: [{ ...raw("13"), edit_history_tweet_ids: ["11", "13"] }, raw("12")],
      meta: { next_token: "more" },
    }),
    Response.json({ data: [raw("10")], meta: {} }),
  );
  const posts = await client().mentions({ ...FROM, after: { time: NOW }, limit: 50 });
  expect(posts.map(({ id, originalId }) => [id, originalId])).toEqual([
    ["10", "10"],
    ["12", "12"],
    ["13", "11"],
  ]);
  expect(posts[0]?.postedAt).toBe(Date.parse(at) / 1000);
  const [first, second] = calls().slice(1);
  expect(first).toContain("max_results=50");
  expect(first).toContain(`start_time=${encodeURIComponent(new Date(NOW * 1000).toISOString())}`);
  expect(second).toContain("pagination_token=more");
});

it("reads nothing from an empty answer", async () => {
  answers(Response.json({ meta: { result_count: 0 } }));
  await expect(client().mentions({ ...FROM, after: { id: "5" }, limit: 10 })).resolves.toEqual([]);
  expect(calls().at(-1)).toContain("since_id=5");
});

it("replies to the post, renewing a session that X ended early", async () => {
  answers(new Response("", { status: 401 }), Response.json({ data: { id: "99" } }));
  await expect(client().reply("10", "Done")).resolves.toBe("99");
  const [, init] = api.mock.calls.at(-1) ?? [];
  expect(init?.body).toBe('{"text":"Done","reply":{"in_reply_to_tweet_id":"10"}}');
  expect(refreshes()).toEqual(["seed", "r1"]);
});

it("tells a refusal from an unknown result", async () => {
  answers(
    new Response("", { status: 429, headers: { "x-rate-limit-reset": "123" } }),
    new Response("", { status: 503 }),
    Response.json({ data: { id: "1", username: "Peep" } }),
  );
  const x = client();
  await expect(x.reply("10", "a")).rejects.toMatchObject({ status: 429, retryAt: 123 });
  await expect(x.reply("10", "a")).rejects.toThrow("X failed: 503");
  await expect(x.me()).resolves.toEqual({ id: "1", handle: "Peep" });
});

it("fits every reply in a post", () => {
  const order = {
    amountIn: 12_345_678_901n,
    amountOut: 98_765_432_109_876n,
    txHash: "f".repeat(64),
    error: "PRICE_BELOW_MINIMUM",
    asset: "XLM",
  };
  for (const status of ["submitting", "confirmed", "rejected", "failed", "unknown"] as const) {
    const text = orderReply({ ...order, status } as Parameters<typeof orderReply>[0]);
    expect(text.length).toBeLessThanOrEqual(280);
  }
});

it("encrypts tokens and verifies the next token before retrying a write", async () => {
  answers(
    Response.json({ data: { id: "1", username: "peep" } }),
    new Response("", { status: 401 }),
    Response.json({ data: { id: "2", username: "peep" } }),
  );
  const reserve = vi.fn();
  const secure = new XClient(tokens(), api, { id: "1", handle: "peep", reserve });
  await expect(secure.reply("1", "test")).rejects.toThrow("Wrong X account");
  expect(calls().filter((u) => u.endsWith("/tweets"))).toHaveLength(1);
  expect(reserve).toHaveBeenCalledTimes(2);
  const stored = db.prepare("SELECT * FROM x_bot_token").get();
  expect(stored?.refresh_token).not.toEqual("r2");
  expect(stored?.access_token).not.toEqual("a2");
});

it("stops after an ambiguous rotation until a new seed is installed", async () => {
  api.mockRejectedValueOnce(new Error("timeout"));
  await expect(tokens().access()).rejects.toThrow("timeout");
  await expect(tokens().access()).rejects.toThrow(/Uncertain/);
  expect(api).toHaveBeenCalledTimes(1);
  answers();
  await expect(tokens("replacement").access()).resolves.toBe("a1");
});
