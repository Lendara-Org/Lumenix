import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { paymentConsent, walletChallenge } from "@peep/shared";
import type { PaymentNetwork } from "@peep/stellar";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthStore } from "../auth/store.ts";
import { loadConfig } from "../config.ts";
import { openDatabase } from "../database.ts";
import { buildServer } from "../server.ts";
import { xDirectory } from "./identity.ts";
import { registerPayments, type PaymentOptions } from "./routes.ts";
import { PaymentStore } from "./store.ts";

const site = "https://peep.example";
const api = "https://api.x.com/2";
const success = site + "/payments?payment=proof";
const failed = site + "/payments?payment=failed";
const xId = "2137640897680740428";
const handle = "luna_demo";
const person = Keypair.random();
const wallet = person.publicKey();
const other = Keypair.random();
const create = { op: "create", handle: "@Luna_Demo", decimal: "2.5", key: randomUUID() };

// Use the production OAuth client and consent verifier, with no live provider or RPC transport.
let user: { id: string; username: string };
const transport = vi.fn<typeof fetch>((url) => {
  switch (url) {
    case api + "/oauth2/token":
      return Promise.resolve(Response.json({ access_token: "temporary-user-token" }));
    case api + "/oauth2/revoke":
      return Promise.resolve(Response.json({ revoked: true }));
    case api + "/users/me":
    case api + "/users/by/username/" + handle:
      return Promise.resolve(Response.json({ data: user }));
    default:
      throw new Error("Unexpected request");
  }
});
const network = {
  checkWallet: vi.fn<PaymentNetwork["checkWallet"]>(),
  prepare: vi.fn<PaymentNetwork["prepare"]>(),
  send: vi.fn<PaymentNetwork["send"]>(),
  status: vi.fn<PaymentNetwork["status"]>(),
};
let db: DatabaseSync;
let app: ReturnType<typeof buildServer>;
let settings: PaymentOptions;
let auth: AuthStore;
let store: PaymentStore;
let time: number;
let cookie: string;

function session(address: string) {
  return "peep_session=" + auth.createSession(address);
}

beforeEach(() => {
  time = 1_800_000_000;
  const now = () => time;
  user = { id: xId, username: "Luna_Demo" };
  transport.mockClear();
  network.checkWallet.mockReset().mockResolvedValue(undefined);
  network.prepare.mockClear();
  db = openDatabase(":memory:");
  app = buildServer(loadConfig({ PUBLIC_APP_URL: site }), { db, now });
  const directory = xDirectory(
    { clientId: "payment-client", clientSecret: "test-client-secret" },
    "directory-token",
    site,
    transport,
  );
  settings = {
    db,
    now,
    site,
    users: new Map([[handle, xId]]),
    allowedHandles: ["Luna_Demo"],
    directory,
    network,
  };
  registerPayments(app, settings);
  auth = new AuthStore(db, now);
  store = new PaymentStore(db, now);
  cookie = session(wallet);
});

afterEach(async () => {
  await app.close();
  db.close();
});

function post(payload: object, token = cookie, address = wallet, origin = site) {
  return app.inject({
    method: "POST",
    url: "/payments",
    headers: { origin, cookie: token },
    payload: { wallet: address, ...payload },
  });
}

async function start() {
  const response = await post({ op: "link" });
  expect(response.statusCode).toBe(200);
  const url = new URL(response.json<{ url: string }>().url);
  const state = url.searchParams.get("state") ?? "";
  expect(state).toHaveLength(43);
  return { state, url };
}

async function callback(
  state: string,
  token = cookie,
  params: Record<string, string> = { code: "once" },
) {
  const query = new URLSearchParams({ state, ...params });
  const response = await app.inject({
    url: "/payments/callback?" + query.toString(),
    headers: { cookie: token },
  });
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.headers["referrer-policy"]).toBe("no-referrer");
  return response.headers.location;
}

async function ticket() {
  const response = await post({ op: "link" });
  const data = response.json<{ nonce: string; expires: number; xId: string; handle: string }>();
  expect(data).toMatchObject({ xId, handle });
  expect(data.nonce).toHaveLength(43);
  return data;
}

function bind(proof: Awaited<ReturnType<typeof ticket>>, signer = person, message?: string) {
  const text =
    message ?? paymentConsent(site, wallet, proof.xId, proof.handle, proof.nonce, proof.expires);
  return {
    op: "bind",
    nonce: proof.nonce,
    signature: Buffer.from(signer.signMessage(text)).toString("base64"),
  };
}

async function proof() {
  const { state } = await start();
  expect(await callback(state)).toBe(success);
  return ticket();
}

describe("Receiving identity with OAuth and wallet consent", () => {
  it("uses a dedicated PKCE callback, revokes the token and waits for explicit wallet consent", async () => {
    const { state, url } = await start();
    expect(url.origin + url.pathname).toBe("https://x.com/i/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "payment-client",
      redirect_uri: site + "/api/payments/callback",
      scope: "tweet.read users.read",
      code_challenge_method: "S256",
    });
    expect(url.href).not.toContain("test-client-secret");
    expect(await callback(state)).toBe(success);
    expect(transport.mock.calls.map(([url]) => url)).toEqual([
      api + "/oauth2/token",
      api + "/users/me",
      api + "/oauth2/revoke",
    ]);
    const body = transport.mock.calls[0]?.[1]?.body;
    if (typeof body !== "string") throw new Error("Expected a URL-encoded OAuth request");
    const form = new URLSearchParams(body);
    expect(form.get("redirect_uri")).toBe(site + "/api/payments/callback");
    expect(form.get("code")).toBe("once");
    const verifier = form.get("code_verifier") ?? "";
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
      url.searchParams.get("code_challenge"),
    );
    expect(transport.mock.calls[1]?.[1]?.headers).toEqual({
      Authorization: "Bearer temporary-user-token",
    });
    expect(transport.mock.calls[2]?.[1]?.body).toBe("token=temporary-user-token");
    const challenge = await ticket();
    expect(await ticket()).toEqual(challenge);
    expect(store.binding(xId)).toBeNull();
    const consent = bind(challenge);
    const record = await post(consent);
    expect(record.statusCode).toBe(200);
    expect(record.headers["cache-control"]).toBe("private, no-store");
    expect(record.json<unknown>()).toMatchObject({ wallet, xId, payments: [] });
    expect((await post(consent)).json<unknown>()).toEqual({ error: "STALE" });
    expect(store.binding(xId)).toEqual({ wallet, xId, version: 1 });
    expect(db.prepare("SELECT * FROM payments_login").all()).toEqual([]);
    expect(db.prepare("SELECT * FROM users").all()).toEqual([]);
    expect(db.prepare("SELECT * FROM x_logins").all()).toEqual([]);
    expect((await post({ op: "unlink" })).json<unknown>()).toMatchObject({ wallet, xId: null });
    expect(store.binding(xId)).toBeNull();
    expect((await post(consent)).json<unknown>()).toEqual({ error: "STALE" });
    expect(network.send).not.toHaveBeenCalled();
  });

  it("rejects other origins, actor substitutions, absent sessions and demo commands", async () => {
    const link = { op: "link" };
    expect((await post(link, cookie, wallet, "https://foreign.example")).statusCode).toBe(403);
    expect((await post(link, "")).statusCode).toBe(401);
    expect((await post(link, cookie, other.publicKey())).statusCode).toBe(401);
    expect((await post({ op: "demo", role: "Luna" })).statusCode).toBe(403);
    expect(network.checkWallet).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it("consumes each OAuth state once, bound to the original wallet session", async () => {
    const previous = await start();
    const { state } = await start();
    expect(await callback(previous.state)).toBe(failed);
    expect(await callback(state, session(wallet))).toBe(failed);
    expect(await callback(state, session(other.publicKey()))).toBe(failed);
    expect(await callback(state, "")).toBe(failed);
    expect(transport).not.toHaveBeenCalled();
    const results = await Promise.all([callback(state), callback(state)]);
    expect(results.sort()).toEqual([failed, success]);
    expect(transport).toHaveBeenCalledTimes(3);
    const consent = bind(await ticket());
    expect((await post(consent, session(wallet))).json<unknown>()).toEqual({ error: "STALE" });
    expect(
      (await post(consent, session(other.publicKey()), other.publicKey())).json<unknown>(),
    ).toEqual({ error: "STALE" });
    expect((await post(consent)).statusCode).toBe(200);
  });

  it("invalidates denied or incomplete callbacks, including mixed error and code", async () => {
    for (const params of [
      { error: "access_denied" },
      { error: "access_denied", code: "mixed" },
      {},
    ]) {
      const { state } = await start();
      expect(await callback(state, cookie, params)).toBe(failed);
      expect(await callback(state)).toBe(failed);
    }
    expect(transport).not.toHaveBeenCalled();
    expect(db.prepare("SELECT * FROM payments_login").all()).toEqual([]);
  });

  it("discards the challenge when the user logs out during the OAuth exchange", async () => {
    const { state } = await start();
    transport.mockImplementationOnce(() => {
      auth.logout(cookie.slice("peep_session=".length));
      return Promise.resolve(Response.json({ access_token: "temporary-user-token" }));
    });
    expect(await callback(state)).toBe(failed);
    expect(transport.mock.calls.at(-1)?.[0]).toBe(api + "/oauth2/revoke");
    expect(db.prepare("SELECT * FROM payments_login").all()).toEqual([]);
    expect(store.binding(xId)).toBeNull();
  });

  it("requires the right signer and purpose, consuming every challenged nonce even on failure", async () => {
    const first = await proof();
    expect((await post(bind(first, other))).json<unknown>()).toEqual({ error: "SIGNATURE" });
    expect((await post(bind(first))).json<unknown>()).toEqual({ error: "STALE" });
    const second = await proof();
    const wrong = walletChallenge(wallet, site, second.nonce, second.expires);
    expect((await post(bind(second, person, wrong))).json<unknown>()).toEqual({
      error: "SIGNATURE",
    });
    const third = await proof();
    await post({ op: "unlink" });
    expect((await post(bind(third))).json<unknown>()).toEqual({ error: "STALE" });
    expect(store.binding(xId)).toBeNull();
  });

  it("refuses stale sessions and rechecks wallet freshness after asynchronous calls", async () => {
    const { state } = await start();
    time += 300;
    expect(await callback(state)).toBe(failed);
    expect(transport).not.toHaveBeenCalled();
    cookie = session(wallet);
    const consent = bind(await proof());
    network.checkWallet.mockImplementationOnce(() => {
      time += 300;
      return Promise.resolve();
    });
    expect((await post(consent)).json<unknown>()).toEqual({ error: "NO_SESSION" });
    expect((await post(consent, session(wallet))).json<unknown>()).toEqual({ error: "STALE" });
    expect(store.binding(xId)).toBeNull();
  });

  it.each([
    { id: "999", username: handle },
    { id: xId, username: "outsider" },
    { id: "not-numeric", username: handle },
  ])("refuses a renamed, reassigned or malformed X account ($username, $id)", async (response) => {
    user = response;
    const { state } = await start();
    expect(await callback(state)).toBe(failed);
    expect(await callback(state)).toBe(failed);
    expect(transport).toHaveBeenCalledTimes(3);
    expect(transport.mock.calls.at(-1)?.[0]).toBe(api + "/oauth2/revoke");
    expect(store.binding(xId)).toBeNull();
  });
});

describe("Payment recipient lookup with simulated X responses", () => {
  it("requires an allowlist with unique IDs and spends no lookup quota on outsiders", async () => {
    expect(() => {
      registerPayments(app, { ...settings, allowedHandles: [] });
    }).toThrow("Invalid payment setup");
    expect(() => {
      registerPayments(app, {
        ...settings,
        allowedHandles: [handle, "sol"],
        users: new Map([
          [handle, xId],
          ["sol", xId],
        ]),
      });
    }).toThrow("Invalid payment setup");
    expect((await post({ ...create, handle: "other" })).json<unknown>()).toEqual({
      error: "NOT_ALLOWED",
    });
    expect(transport).not.toHaveBeenCalled();
    expect(db.prepare("SELECT * FROM payments_usage").all()).toEqual([]);
  });

  it("uses the directory bearer only for canonical username lookup and checks the ID again at acceptance", async () => {
    const sol = other.publicKey();
    const created = await post(create, session(sol), sol);
    expect(created.statusCode).toBe(200);
    expect(transport).toHaveBeenCalledWith(
      api + "/users/by/username/" + handle,
      expect.objectContaining({
        headers: { Authorization: "Bearer directory-token" },
        redirect: "error",
      }),
    );
    const [p] = store.list(sol);
    expect(p).toMatchObject({ status: "invited", handle, xId, destination: null });
    expect((await post(bind(await proof()))).statusCode).toBe(200);
    user = { id: "999", username: handle };
    const result = await post({ op: "accept", id: p?.id });
    expect(result.json<unknown>()).toEqual({ error: "IDENTITY_CHANGED" });
    expect(store.list(sol)).toEqual([p]);
    expect(network.prepare).not.toHaveBeenCalled();
  });

  it("stops on a bad response, provider error or exhausted shared budget", async () => {
    user = { id: xId, username: "other" };
    expect((await post(create)).json<unknown>()).toEqual({ error: "IDENTITY_CHANGED" });
    transport.mockResolvedValueOnce(Response.json({ data: { id: 123, username: handle } }));
    expect((await post(create)).json<unknown>()).toEqual({ error: "UNAVAILABLE" });
    transport.mockResolvedValueOnce(new Response("rate limit", { status: 429 }));
    expect((await post(create)).statusCode).toBe(503);
    expect(db.prepare("SELECT count(*) AS count FROM payments_usage").get()?.count).toBe(3);
    const reserve = db.prepare("INSERT INTO payments_usage(at) VALUES(?)");
    for (let i = 3; i < 96; i++) reserve.run(time);
    expect((await post(create)).json<unknown>()).toEqual({ error: "BUSY" });
    expect(transport).toHaveBeenCalledTimes(3);
    expect(store.list(wallet)).toEqual([]);
    time += 86400;
    user = { id: xId, username: handle };
    expect((await post(create, session(wallet))).statusCode).toBe(200);
  });
});
