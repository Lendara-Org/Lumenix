import { vaultAddress } from "@peep/stellar";
import { Keypair } from "@stellar/stellar-sdk";
import { beforeEach, expect, it, vi } from "vitest";
import { loadConfig } from "../config.ts";
import { openDatabase } from "../database.ts";
import { OrderStore } from "../orders/store.ts";
import { buildServer } from "../server.ts";
import { Trial } from "../bot/trial.ts";
import { Bot } from "../bot/bot.ts";
import { MentionStore } from "../bot/store.ts";
import { OrderWorker } from "../orders/worker.ts";
import { fakeVault, FakeNetwork, NOW } from "../testing.ts";

const ORIGIN = "http://127.0.0.1:5173";
const X_APP = {
  X_LINK_ENABLED: "true",
  X_OAUTH_CLIENT_ID: "client",
  X_OAUTH_CLIENT_SECRET: "app-secret",
  X_ALLOWED_HANDLES: "Ana_Dev",
};

let now: number;
let xUser: { id: string; username: string };
let db: ReturnType<typeof openDatabase>;
let app: ReturnType<typeof buildServer>;

const xApi = vi.fn<typeof fetch>((input) => {
  const url = input as string;
  const body = url.endsWith("/token") ? { access_token: "user-token" } : { data: xUser };
  return Promise.resolve(Response.json(body));
});

beforeEach(() => {
  now = NOW;
  xUser = { id: "42", username: "ana_dev" };
  xApi.mockClear();
  db = openDatabase(":memory:");
  app = buildServer(loadConfig(X_APP), {
    db,
    now: () => now,
    generation: () => Promise.resolve(1),
    fetch: xApi,
  });
});

function post(url: string, payload: object = {}, cookie = "", origin = ORIGIN) {
  return app.inject({ method: "POST", url, payload, headers: { origin, cookie } });
}

async function challenge(keypair: Keypair) {
  const response = await post("/auth/challenge", { address: keypair.publicKey() });
  return response.json<{ nonce: string; message: string }>();
}

const sign = (keypair: Keypair, message: string) =>
  Buffer.from(keypair.signMessage(message)).toString("base64");

async function signIn(keypair: Keypair): Promise<string> {
  const { nonce, message } = await challenge(keypair);
  const response = await post("/auth/verify", { nonce, signature: sign(keypair, message) });
  expect(response.statusCode).toBe(200);
  return String(response.headers["set-cookie"]).split(";", 1).join("");
}

async function startX(cookie: string): Promise<URL> {
  const response = await post("/auth/x/start", {}, cookie);
  return new URL(response.json<{ url: string }>().url);
}

async function comeBack(cookie: string, query: Record<string, string>) {
  const url = `/auth/x/callback?${new URLSearchParams(query).toString()}`;
  const response = await app.inject({ url, headers: { cookie } });
  return response.headers.location;
}

async function link(keypair: Keypair) {
  const cookie = await signIn(keypair);
  const state = (await startX(cookie)).searchParams.get("state") ?? "";
  return { cookie, state, location: await comeBack(cookie, { state, code: "one-time" }) };
}

const me = async (cookie: string) =>
  (await app.inject({ url: "/me", headers: { cookie } })).json<{ session: unknown }>().session;

it("links a proven wallet to a proven X account, and unlinks it", async () => {
  const owner = Keypair.random();
  const { cookie, location } = await link(owner);
  expect(location).toBe(`${ORIGIN}/app?x=linked`);
  expect(await me(cookie)).toEqual({
    wallet: owner.publicKey(),
    xHandle: "ana_dev",
    vault: vaultAddress(owner.publicKey()),
    generation: 1,
  });
  const store = new OrderStore(db, () => now);
  expect(store.findAccount("42")).toMatchObject({
    vault: vaultAddress(owner.publicKey()),
    linkedAt: NOW,
  });

  expect((await post("/auth/x/unlink", {}, cookie)).statusCode).toBe(200);
  expect(await me(cookie)).toBeNull();
  expect(store.findAccount("42")).toBeUndefined();
});

it("asks X only for the identity, with PKCE, and revokes the token", async () => {
  const cookie = await signIn(Keypair.random());
  const url = await startX(cookie);
  expect(url.origin + url.pathname).toBe("https://x.com/i/oauth2/authorize");
  expect(url.search).toContain("scope=tweet.read%20users.read&");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    client_id: "client",
    redirect_uri: `${ORIGIN}/api/auth/x/callback`,
    code_challenge_method: "S256",
  });
  expect(url.href).not.toContain("app-secret");

  await comeBack(cookie, { state: url.searchParams.get("state") ?? "", code: "one-time" });
  expect(xApi.mock.calls.map(([called]) => called)).toEqual([
    "https://api.x.com/2/oauth2/token",
    "https://api.x.com/2/users/me",
    "https://api.x.com/2/oauth2/revoke",
  ]);
});

it("names the site in the message and sets a cookie that scripts cannot read", async () => {
  const owner = Keypair.random();
  const { nonce, message } = await challenge(owner);
  expect(message).toContain(`Site: ${ORIGIN}`);
  expect(message).toContain(owner.publicKey());
  const response = await post("/auth/verify", { nonce, signature: sign(owner, message) });
  expect(response.headers["set-cookie"]).toMatch(/HttpOnly; SameSite=Lax/);
});

it("refuses a wrong, repeated or late signature", async () => {
  const owner = Keypair.random();
  const verify = async (signer: Keypair, late = 0) => {
    const { nonce, message } = await challenge(owner);
    now += late;
    const body = { nonce, signature: sign(signer, message) };
    return { body, status: (await post("/auth/verify", body)).statusCode };
  };
  expect((await verify(Keypair.random())).status).toBe(401);
  expect((await verify(owner, 301)).status).toBe(401);
  const { body, status } = await verify(owner);
  expect(status).toBe(200);
  expect((await post("/auth/verify", body)).statusCode).toBe(401);
  expect((await post("/auth/verify", { nonce: "x" })).statusCode).toBe(400);
  expect((await post("/auth/challenge", { address: "GNOPE" })).statusCode).toBe(400);
});

it("refuses other sites and visitors without a session", async () => {
  const cookie = await signIn(Keypair.random());
  for (const url of ["/auth/challenge", "/auth/verify", "/auth/x/start", "/auth/x/unlink"]) {
    expect((await post(url, {}, cookie, "https://evil.example")).statusCode).toBe(403);
  }
  expect((await post("/auth/x/start")).statusCode).toBe(401);
  expect((await post("/auth/x/unlink")).statusCode).toBe(401);
  expect(await me("peep_session=guess")).toBeNull();
  now += 8 * 86_400;
  expect(await me(cookie)).toBeNull();
});

it("finishes a login only once and only in the session that started it", async () => {
  const cookie = await signIn(Keypair.random());
  const other = await signIn(Keypair.random());
  const state = (await startX(cookie)).searchParams.get("state") ?? "";
  const failed = `${ORIGIN}/app?x=failed`;
  expect(await comeBack(other, { state, code: "c" })).toBe(failed);
  expect(await comeBack("", { state, code: "c" })).toBe(failed);
  expect(await comeBack(cookie, { state: "guess", code: "c" })).toBe(failed);
  expect(await comeBack(cookie, {})).toBe(failed);
  expect(xApi).not.toHaveBeenCalled();

  expect(await comeBack(cookie, { state, error: "access_denied" })).toBe(
    `${ORIGIN}/app?x=declined`,
  );
  expect(await comeBack(cookie, { state, code: "c" })).toBe(failed);
});

it("does not let a second wallet take an X account", async () => {
  await link(Keypair.random());
  const second = await link(Keypair.random());
  expect(second.location).toBe(`${ORIGIN}/app?x=taken`);
  expect(await me(second.cookie)).toMatchObject({ xHandle: null });
});

it("links only the accounts on the list", async () => {
  xUser = { id: "43", username: "stranger" };
  const { cookie, location } = await link(Keypair.random());
  expect(location).toBe(`${ORIGIN}/app?x=not_allowed`);
  expect(await me(cookie)).toMatchObject({ xHandle: null });

  xUser = { id: "42", username: "ana_dev" };
  app = buildServer(
    { ...loadConfig(X_APP), X_ALLOWED_HANDLES: [] },
    {
      db,
      now: () => now,
      generation: () => Promise.resolve(1),
      fetch: xApi,
    },
  );
  expect((await link(Keypair.random())).location).toBe(`${ORIGIN}/app?x=not_allowed`);
});

it("links nothing when X fails or answers something else", async () => {
  xApi.mockResolvedValueOnce(new Response("no", { status: 400 }));
  expect((await link(Keypair.random())).location).toBe(`${ORIGIN}/app?x=failed`);
  xUser = { id: "not-a-number", username: "ana_dev" };
  expect((await link(Keypair.random())).location).toBe(`${ORIGIN}/app?x=failed`);
});

it("says when the server has no X app", async () => {
  app = buildServer(loadConfig({}), { db, now: () => now });
  const cookie = await signIn(Keypair.random());
  expect((await post("/auth/x/start", {}, cookie)).statusCode).toBe(503);
  expect(() => loadConfig({ X_OAUTH_CLIENT_ID: "client" })).toThrow("Set both or neither");
});

it("invalidates every outstanding login on unlink, including during callback", async () => {
  const owner = Keypair.random();
  const { cookie } = await link(owner);
  const second = await signIn(owner);
  const state = (await startX(second)).searchParams.get("state") ?? "";
  await post("/auth/x/unlink", {}, cookie);
  expect(await comeBack(second, { state, code: "one" })).toBe(ORIGIN + "/app?x=failed");
  let checks = 0;
  app = buildServer(loadConfig(X_APP), {
    db,
    now: () => now,
    fetch: xApi,
    generation: (wallet) => {
      if (++checks === 3) new OrderStore(db, () => now).unlinkX(wallet);
      return Promise.resolve(1);
    },
  });
  expect((await link(owner)).location).toBe(ORIGIN + "/app?x=failed");
  expect(new OrderStore(db, () => now).findAccount("42")).toBeUndefined();
});
it("requires recent proof and supports logout", async () => {
  const cookie = await signIn(Keypair.random());
  now += 301;
  expect(await me(cookie)).not.toBeNull();
  expect((await post("/auth/x/start", {}, cookie)).statusCode).toBe(401);
  await post("/auth/logout", {}, cookie);
  expect(await me(cookie)).toBeNull();
});

it("pins the selected vault and its generation before leaving for X", async () => {
  const owner = Keypair.random();
  const cookie = await signIn(owner);
  const vault = vaultAddress(owner.publicKey());
  let generation = 1;
  const lookup = vi.fn(() => Promise.resolve(generation));
  app = buildServer(loadConfig(X_APP), { db, now: () => now, generation: lookup, fetch: xApi });
  const state = (await startX(cookie)).searchParams.get("state") ?? "";
  expect(lookup).toHaveBeenCalledWith(owner.publicKey(), vault);
  generation++;
  expect(await comeBack(cookie, { state, code: "one" })).toBe(ORIGIN + "/app?x=failed");
  expect(xApi).not.toHaveBeenCalled();
  expect(new OrderStore(db, () => now).findAccount("42")).toBeUndefined();
});
it("prevents a superseded callback from replacing a newer link", async () => {
  const owner = Keypair.random();
  const first = await signIn(owner);
  const old = (await startX(first)).searchParams.get("state") ?? "";
  const second = await link(owner);
  expect(second.location).toBe(ORIGIN + "/app?x=linked");
  xUser = { id: "43", username: "ana_dev" };
  expect(await comeBack(first, { state: old, code: "old" })).toBe(ORIGIN + "/app?x=failed");
  expect(new OrderStore(db, () => now).findAccount("42")).toBeDefined();
});

it("returns only the proven wallet's order history with integer strings, even after unlink", async () => {
  const owner = Keypair.random();
  const { cookie } = await link(owner);
  const vault = vaultAddress(owner.publicKey());
  const orders = new OrderStore(db, () => now);
  const account = orders.findAccount("42");
  if (!account) throw new Error("Missing account");
  const order = orders.create({
    source: "x",
    sourceId: "post",
    vault,
    userId: account.userId,
    authorId: "42",
    amountIn: 9007199254740993n,
    postedAt: now + 1,
  });
  const get = (session: string) =>
    app.inject({ url: "/me/orders?vault=" + vault, headers: { cookie: session } });
  expect((await get("")).statusCode).toBe(401);
  const other = await signIn(Keypair.random());
  expect((await get(other)).json()).toMatchObject({ orders: [] });
  expect((await get(cookie)).json()).toEqual({
    wallet: owner.publicKey(),
    vault,
    orders: [
      {
        id: order.id,
        status: "pending",
        postedAt: now + 1,
        amountIn: "9007199254740993",
        amountOut: null,
        txHash: null,
        error: null,
        payeeHandle: null,
      },
    ],
  });
  await post("/auth/x/unlink", {}, cookie);
  expect((await get(cookie)).statusCode).toBe(401);
  const again = await signIn(owner);
  expect((await get(again)).json()).toMatchObject({
    orders: [{ id: order.id, status: "rejected", error: "NO_PERMISSION" }],
  });
});

it("carries a signed session through a simulated X post, worker restart, private history and unlink", async () => {
  const owner = Keypair.random();
  const vault = vaultAddress(owner.publicKey());
  const { cookie } = await link(owner);
  const clock = () => now;
  const rpc = new FakeNetwork();
  rpc.vault = fakeVault({ owner: owner.publicKey() });
  const orders = new OrderStore(db, clock);
  const onError = vi.fn();
  const authors = ["ana_dev"];
  const postTime = ++now;
  const text = "@peep swap 0.00001 XLM to AQUA";
  const posts = [{ id: "100", originalId: "100", authorId: "42", text, postedAt: postTime }];
  const reply = vi.fn().mockResolvedValue("200");
  const bot = new Bot(
    {
      x: {
        me: () => Promise.resolve({ id: "1", handle: "peep" }),
        mentions: () => Promise.resolve(posts),
        reply,
      },
      mentions: new MentionStore(db, clock),
      orders,
      quote: (n) => rpc.quote(n),
    },
    {
      authors,
      accountId: "1",
      handle: "peep",
      pollSeconds: 15,
      orderTtlSeconds: 300,
      dailyMentions: 100,
      now: clock,
      onError,
    },
  );
  const restart = () =>
    new OrderWorker(new OrderStore(db, clock), rpc, {
      authors,
      now: clock,
      onError,
      orderTtlSeconds: 300,
      slippageBps: 100,
    });
  const history = () => app.inject({ url: "/me/orders?vault=" + vault, headers: { cookie } });
  await bot.tick();
  expect((await history()).json()).toMatchObject({
    wallet: owner.publicKey(),
    vault,
    orders: [{ status: "pending", amountIn: "100" }],
  });
  rpc.mode = "include-but-hide-the-answer";
  await restart().tick();
  expect(onError).toHaveBeenCalledOnce();
  expect((await history()).json()).toMatchObject({
    orders: [{ status: "submitting", amountOut: null }],
  });
  expect(reply).not.toHaveBeenCalled();
  await restart().tick();
  now += 15;
  await bot.tick();
  await bot.tick();
  expect(reply).toHaveBeenCalledOnce();
  expect((await history()).json()).toMatchObject({
    orders: [{ status: "confirmed", amountOut: "45000" }],
  });
  posts.push({ id: "101", originalId: "101", authorId: "42", text, postedAt: now });
  now += 15;
  await bot.tick();
  expect(orders.nextPending()?.sourceId).toBe("101");
  expect((await post("/auth/x/unlink", {}, cookie)).statusCode).toBe(200);
  expect((await history()).statusCode).toBe(401);
  await restart().tick();
  expect(orders.history(owner.publicKey(), vault)[0]).toMatchObject({
    status: "rejected",
    error: "NO_PERMISSION",
  });
  expect(rpc.received).toHaveLength(1);
  expect(rpc.executed).toHaveLength(1);
  expect(onError).toHaveBeenCalledOnce();
});

it("gates real OAuth by trial wallet, bot identity and deadline", async () => {
  const wallet = Keypair.random();
  const config = loadConfig({
    ...X_APP,
    X_BOT_LIVE: "true",
    WORKER_ENABLED: "true",
    X_BOT_ID: "5",
    X_BOT_REFRESH_TOKEN: "test",
    OPERATOR_SECRET_KEY: Keypair.random().secret(),
    X_TRIAL_UNTIL: String(now + 600),
    X_TRIAL_WALLET: wallet.publicKey(),
  });
  const clock = () => now;
  const trial = new Trial(db, { wallet: wallet.publicKey(), until: now + 600, now: clock });
  app = buildServer(config, {
    db,
    now: clock,
    fetch: xApi,
    trial,
    generation: () => Promise.resolve(1),
    workerMode: () => "execute",
  });
  const data = async () => (await app.inject("/bot")).json<{ live: boolean; canLinkX: boolean }>();
  expect(await data()).toMatchObject({ canLinkX: false, live: false });
  const orders = new OrderStore(db, clock);
  await trial.tick({
    orders,
    worker: new OrderWorker(orders, new FakeNetwork(), {
      now: clock,
      orderTtlSeconds: 300,
      slippageBps: 100,
      onError: vi.fn(),
    }),
    x: {
      me: () => Promise.resolve({ id: "5", handle: "peep" }),
      mentions: vi.fn(),
      reply: vi.fn(),
    },
    handle: "peep",
    accountId: "5",
    authors: ["ana_dev"],
    pollSeconds: 15,
  });
  expect(await data()).toMatchObject({ canLinkX: true, live: true });
  expect((await post("/auth/x/start", {}, await signIn(Keypair.random()))).statusCode).toBe(503);
  const { location } = await link(wallet);
  expect(location).toBe(ORIGIN + "/app?x=linked");
  expect(orders.linkedAuthor(wallet.publicKey())?.id).toBe("42");
  expect(xApi).toHaveBeenCalledTimes(3);
  now += 600;
  expect(await data()).toMatchObject({ canLinkX: false, live: false });
  expect((await post("/auth/x/start", {}, await signIn(wallet))).statusCode).toBe(503);
  expect(xApi).toHaveBeenCalledTimes(3);
});

it("keeps the names of recipients private to the wallet that proved itself", async () => {
  const [owner, payee] = [Keypair.random(), Keypair.random().publicKey()];
  const save = (body: object, cookie: string, origin?: string) =>
    post("/me/payees", body, cookie, origin);
  const list = async (cookie: string) =>
    await app.inject({ url: "/me/payees", headers: { cookie } });
  const name = { handle: "Bea", address: payee };
  expect((await app.inject("/bot")).json()).toMatchObject({ payments: true });
  expect((await save(name, "")).statusCode).toBe(401);
  expect((await list("")).statusCode).toBe(401);

  const cookie = await signIn(owner);
  expect((await save(name, cookie, "https://evil.example")).statusCode).toBe(403);
  for (const bad of [
    { ...name, handle: "@bea" },
    { ...name, handle: "" },
    { ...name, address: vaultAddress(payee) },
    { ...name, address: payee.slice(1) },
    { ...name, wallet: payee },
  ])
    expect((await save(bad, cookie)).statusCode).toBe(400);
  expect((await list(cookie)).json()).toMatchObject({ payees: [] });

  expect((await save(name, cookie)).statusCode).toBe(200);
  expect((await list(cookie)).json()).toEqual({
    wallet: owner.publicKey(),
    payees: [{ handle: "bea", address: payee }],
  });
  expect((await list(await signIn(Keypair.random()))).json()).toMatchObject({ payees: [] });
});
