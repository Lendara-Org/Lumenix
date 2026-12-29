import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { TESTNET } from "@peep/stellar";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { apiPath, createCloud } from "../cloud.ts";
import { FakeNetwork, NOW, VAULT } from "../testing.ts";
import { OrderWorker } from "../orders/worker.ts";
import { XTokens } from "../bot/tokens.ts";
import { backend } from "./auth.ts";
import { runExclusive } from "./jobs.ts";
import { migrate, schemaVersion } from "./migrate.ts";
import { PgOrders } from "./orders.ts";
import { PgMentions } from "./mentions.ts";

const ci = process.env.PEEP_TEST_PG === "1";
const local = ci ? undefined : mkdtempSync(join(tmpdir(), "peep-pg-"));
const host = local ?? "127.0.0.1";
const port = ci ? 5432 : 55849;
const database = "peep_test";
const open = () =>
  postgres({
    host,
    port,
    database,
    ...(ci ? { username: "postgres" } : {}),
    prepare: false,
    onnotice: () => undefined,
  });
const sql = open(),
  other = open();
let time = NOW;
const now = () => time;
const db = backend(sql, now),
  peer = backend(other, now);
const orders = new PgOrders(sql, now),
  replica = new PgOrders(other, now);
const mentions = new PgMentions(sql, now);
const wallet = "GOWNER";
const origin = "https://example.org";

let started = false;
beforeAll(async () => {
  if (local) {
    const dir = join(local, "db");
    execFileSync("initdb", ["-D", dir, "-A", "trust", "--locale=C", "-E", "UTF8", "--no-sync"]);
    execFileSync("pg_ctl", [
      "-D",
      dir,
      "-o",
      "-k " + local + " -p 55849 -h ''",
      "-l",
      join(local, "log"),
      "-w",
      "start",
    ]);
    started = true;
    execFileSync("createdb", ["-h", local, "-p", "55849", database]);
  }
  // Real data was made with the first version.
  await Promise.all([migrate(sql, 1), migrate(other, 1)]);
}, 30000);
afterAll(async () => {
  await Promise.all([sql.end(), other.end()]);
  if (local) {
    if (started) execFileSync("pg_ctl", ["-D", join(local, "db"), "-w", "stop"]);
    rmSync(local, { recursive: true });
  }
});
beforeEach(async () => {
  time = NOW;
  await sql`TRUNCATE peep.accounts, peep.orders, peep.mentions, peep.sessions, peep.x_logins, peep.tokens, peep.jobs, peep.usage, peep.rate_limit, peep.cursor`;
  if ((await schemaVersion(sql)) === 2) await sql`TRUNCATE peep.payees`;
});

async function link() {
  const token = await db.auth.createSession(wallet);
  await db.auth.startXLogin(token, "state", "challenge", VAULT, 1);
  expect(await peer.auth.takeXLogin(token, "wrong")).toBeUndefined();
  expect(await peer.auth.takeXLogin(token, "state")).toMatchObject({ generation: 1, vault: VAULT });
  expect(await db.auth.takeXLogin(token, "state")).toBeUndefined();
  await db.link(token, "state", wallet, "7", VAULT, 1, "ana");
  expect(await peer.auth.findSession(token)).toMatchObject({ xHandle: "ana", vault: VAULT });
  const user = await replica.findAccount("7");
  if (!user) throw new Error("Missing link");
  time++;
  return {
    token,
    post: {
      userId: user.userId,
      source: "x" as const,
      sourceId: "22",
      authorId: "7",
      vault: VAULT,
      amountIn: 100n,
      postedAt: time,
    },
  };
}

const cloudEnv = { PUBLIC_APP_URL: origin, CRON_SECRET: "z".repeat(40) };

/** Runs first: the deployed code meets the first version until someone runs the migration. */
it("works before the second migration, which keeps the data and turns payments on", async () => {
  const { post } = await link();
  const app = createCloud(sql, cloudEnv);
  const payee = { handle: "bea", address: Keypair.random().publicKey() };
  expect(await schemaVersion(sql)).toBe(1);
  expect((await app.inject("/health")).statusCode).toBe(200);
  expect((await app.inject("/bot")).json()).toMatchObject({ payments: false });
  expect(await db.payments()).toBe(false);
  expect(await orders.findPayee(post.userId, "bea")).toBeUndefined();
  const swap = await orders.create(post);
  await expect(orders.create({ ...post, sourceId: "23", payee })).rejects.toThrow();
  expect(await db.accounts.history(wallet, VAULT)).toMatchObject([{ payeeHandle: null }]);

  await Promise.all([migrate(sql), migrate(other)]);
  await migrate(sql);
  expect(await schemaVersion(sql)).toBe(2);
  expect(await orders.get(swap.id)).toEqual(swap);
  expect((await app.inject("/health")).statusCode).toBe(200);
  expect((await app.inject("/bot")).json()).toMatchObject({ payments: true });
  await db.accounts.setPayee(wallet, payee);
  expect(await orders.findPayee(post.userId, "Bea")).toEqual(payee);
  await app.close();
});

it("keeps names per wallet, pays only the stored address and shows it in the history", async () => {
  const [bea, bob] = [Keypair.random().publicKey(), Keypair.random().publicKey()];
  await db.accounts.setPayee(wallet, { handle: "Bea", address: bob });
  await peer.accounts.setPayee(wallet, { handle: "bea", address: bea });
  await db.accounts.setPayee("GOTHER", { handle: "bob", address: bob });
  expect(await peer.accounts.payees(wallet)).toEqual([{ handle: "bea", address: bea }]);
  const { post } = await link();
  expect(await orders.findPayee(post.userId, "bob")).toBeUndefined();

  const payee = await orders.findPayee(post.userId, "BEA");
  if (!payee) throw new Error("Missing name");
  const paid = await orders.create({ ...post, payee });
  await db.accounts.setPayee(wallet, { handle: "bea", address: bob });
  expect(await replica.get(paid.id)).toMatchObject({ payee: bea, payeeHandle: "bea" });
  expect(await db.accounts.history(wallet, VAULT)).toMatchObject([{ payeeHandle: "bea" }]);

  for (let i = 0; i < 99; i++)
    await db.accounts.setPayee(wallet, { handle: `name${String(i)}`, address: bob });
  await expect(db.accounts.setPayee(wallet, { handle: "extra", address: bob })).rejects.toThrow();
  await db.accounts.setPayee(wallet, { handle: "bea", address: bea });
});

it("shares challenges and revokes outstanding credentials across instances", async () => {
  const { nonce } = await db.auth.createChallenge(wallet, origin);
  const attempts = await Promise.all([
    db.auth.takeChallenge(nonce),
    peer.auth.takeChallenge(nonce),
  ]);
  expect(attempts.filter(Boolean)).toHaveLength(1);
  const { token, post } = await link();
  await expect(peer.link(token, "state", wallet, "7", VAULT, 1, "ana")).rejects.toThrow("Stale");
  await expect(orders.create({ ...post, postedAt: NOW })).rejects.toThrow();
  const o = await orders.create(post);
  await peer.accounts.unlinkX(wallet);
  expect(await db.auth.findSession(token)).toBeUndefined();
  expect(await replica.authorized(o, ["ana"])).toBe(false);
  expect(await orders.get(o.id)).toMatchObject({ status: "rejected" });
  expect(await orders.latestOf(o.userId)).toBeUndefined();
  await expect(orders.create({ ...post, sourceId: "23" })).rejects.toThrow();
});

it("persists the signature before sending and reconciles a lost reply by hash", async () => {
  const { post } = await link();
  const [a, b] = await Promise.all([orders.create(post), replica.create(post)]);
  expect(a.id).toBe(b.id);
  const network = new FakeNetwork();
  network.mode = "include-but-hide-the-answer";
  const onError = vi.fn();
  const settings = { authors: ["ANA"], now, slippageBps: 100, orderTtlSeconds: 300, onError };
  await new OrderWorker(orders, network, settings).tick();
  expect(onError).toHaveBeenCalledOnce();
  expect((await replica.inFlight())?.txHash).toBeTruthy();
  await new OrderWorker(replica, network, settings).monitor();
  expect(network.received).toHaveLength(1);
  expect(await db.accounts.history(wallet, VAULT)).toMatchObject([
    { status: "confirmed", amountIn: "100", amountOut: "45000" },
  ]);
  expect(await peer.accounts.history("other", VAULT)).toHaveLength(0);
});

it("allows only one signer and retains exact integer amounts across restarts", async () => {
  const { post } = await link();
  const large = 10n ** 30n;
  const o = await orders.create({ ...post, amountIn: large });
  expect(o.amountIn).toBe(large);
  const s = {
    sign: vi.fn(() => ({ xdr: "test", hash: "hash" })),
    minOut: large,
    quotedOut: large,
    nonce: 1n,
    generation: 1,
    expiresAt: time + 50,
  };
  expect(await orders.startSubmission(o, s, ["unlisted"])).toBeNull();
  await Promise.all([
    orders.startSubmission(o, s, ["ana"]),
    replica.startSubmission(o, s, ["ana"]),
  ]);
  expect(s.sign).toHaveBeenCalledOnce();
  await orders.markUnknown(o.id);
  expect((await replica.unknown())?.txHash).toBe("hash");
  await expect(
    orders.confirm(o.id, { amountOut: large - 1n, fee: 10n, ledger: 2 }),
  ).rejects.toThrow();
  await replica.confirm(o.id, { amountOut: large, fee: 10n, ledger: 2 });
  await orders.fail(o.id, "UNVERIFIED");
  expect((await orders.latestOf(o.userId))?.amountOut).toBe(large);
});

it("shares X reservations, cursor and uncertain replies without resending", async () => {
  const settle = await mentions.reserve("read", 10, 10);
  await expect(new PgMentions(other, now).reserve("read", 1, 10)).rejects.toThrow();
  await settle(3);
  expect(await mentions.readToday()).toBe(3);
  const p = { id: "90", originalId: "89", authorId: "7", postedAt: NOW, text: "hello" };
  await mentions.advance(p);
  await mentions.add(p, { text: "reply" }, true);
  expect(await mentions.latest()).toEqual({ id: "90", postedAt: NOW });
  expect(await mentions.wasInvited("7")).toBe(true);
  expect(await mentions.has("89")).toBe(true);
  expect(await mentions.hasReady()).toBe(true);
  expect(await mentions.takeReply()).toMatchObject({ text: "reply" });
  await mentions.closeInterrupted();
  expect(await mentions.takeReply()).toBeUndefined();
  await db.reserveIdentity();
  expect(await mentions.used("identity")).toBe(1);
  const exchange = vi.fn(() =>
    Promise.resolve(
      Response.json({ access_token: "next", refresh_token: "rotated", expires_in: 3600 }),
    ),
  );
  const tokens = new XTokens(
    sql,
    { clientId: "client", clientSecret: "test" },
    "seed",
    now,
    exchange,
  );
  expect(await tokens.access()).toBe("next");
  expect(await tokens.access()).toBe("next");
  expect(exchange).toHaveBeenCalledOnce();
  await tokens.expire();
  expect((await sql`SELECT refresh_token FROM peep.tokens`)[0]?.refresh_token).not.toBe("rotated");
});

it("authenticates the monitor and rejects public invocations, live X and non-testnet requests", async () => {
  const secret = "z".repeat(40);
  const env = { PUBLIC_APP_URL: origin, CRON_SECRET: secret };
  expect(() => createCloud(sql, { ...env, NETWORK: "mainnet" })).toThrow();
  const app = createCloud(sql, env);
  expect(apiPath("/api/peep?__path=me%2Forders&vault=V")).toBe("/me/orders?vault=V");
  expect(apiPath("/api/health")).toBe("/health");
  expect((await app.inject("/health")).statusCode).toBe(200);
  expect((await app.inject("/bot")).json()).toMatchObject({
    live: false,
    canLinkX: false,
    payments: true,
  });
  expect((await app.inject("/me/payees")).statusCode).toBe(401);
  const url = "/jobs/worker",
    headers = { authorization: "Bearer " + secret };
  expect((await app.inject(url)).statusCode).toBe(401);
  expect((await app.inject({ url, headers, method: "POST" })).statusCode).toBe(403);
  expect((await app.inject({ url, headers })).json()).toEqual({ started: true, mode: "monitor" });
  await runExclusive(other, now, async () => {
    expect((await app.inject({ url, headers })).json()).toMatchObject({ started: false });
  });
  expect((await app.inject({ url: "/auth/logout", method: "POST" })).statusCode).toBe(403);
  await sql`UPDATE peep.rate_limit SET requests=60`;
  expect(
    (await app.inject({ url: "/auth/logout", method: "POST", headers: { origin } })).statusCode,
  ).toBe(429);
  await app.close();
});

it("preserves the sole vault parameter through the deployed history rewrite", async () => {
  const env = { PUBLIC_APP_URL: origin, CRON_SECRET: "c".repeat(40) };
  const app = createCloud(sql, env);
  const session = await backend(sql, () => Math.floor(Date.now() / 1000)).auth.createSession(
    wallet,
  );
  const headers = { cookie: "peep_session=" + session };
  const { rewrites } = JSON.parse(
    readFileSync(new URL("../../../../vercel.json", import.meta.url), "utf8"),
  ) as { rewrites: { source: string; destination: string }[] };
  expect(rewrites.map((rule) => rule.source)).toContain("/api/me/payees");
  const route = rewrites.find((rule) => rule.source === "/api/me/orders");
  if (!route) throw new Error("History must not capture dynamic route parameters");
  for (const path of [route.source, route.destination]) {
    const target = new URL(path, origin);
    target.searchParams.set("vault", TESTNET.assets.XLM.contract);
    const url = apiPath(target.href);
    expect((await app.inject({ url, headers })).statusCode).toBe(200);
    expect((await app.inject({ url: url + "&extra=1", headers })).statusCode).toBe(400);
    expect((await app.inject({ url: url + "&vault=V", headers })).statusCode).toBe(400);
  }
  await app.close();
});
