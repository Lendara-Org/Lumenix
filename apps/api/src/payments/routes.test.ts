import { randomUUID } from "node:crypto";
import { paymentConsent } from "@peep/shared";
import { TESTNET } from "@peep/stellar";
import { Keypair, Transaction } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadConfig } from "../config.ts";
import { openDatabase } from "../database.ts";
import { buildServer } from "../server.ts";
import { registerPayments } from "./routes.ts";
import { demoIds, Simulator } from "./simulator.ts";
import { configurePayments } from "./setup.ts";
import type { Payment } from "./store.ts";
import { AuthStore } from "../auth/store.ts";

const origin = "http://127.0.0.1:5173";
const config = loadConfig({
  PUBLIC_APP_URL: origin,
  X_ALLOWED_HANDLES: "luna_demo",
  X_OAUTH_CLIENT_ID: "test",
  X_OAUTH_CLIENT_SECRET: "test",
});
const sol = Keypair.random(),
  luna = Keypair.random(),
  nico = Keypair.random();
let time: number;
const now = () => time;
let db: ReturnType<typeof openDatabase>, app: ReturnType<typeof buildServer>, sim: Simulator;
const sessions = new Map<Keypair, string>();
beforeEach(() => {
  time = 1800000000;
  db = openDatabase(":memory:");
  app = buildServer(config, { db, now });
  const auth = new AuthStore(db, now);
  for (const who of [sol, luna, nico])
    sessions.set(who, "peep_session=" + auth.createSession(who.publicKey()));
});
afterEach(async () => {
  await app.close();
  db.close();
});
function post(who: Keypair, op: string, extra: object = {}) {
  return app.inject({
    method: "POST",
    url: "/payments",
    headers: { origin, cookie: sessions.get(who) ?? "" },
    payload: { wallet: who.publicKey(), op, ...extra },
  });
}
async function state(who: Keypair, op = "list", extra: object = {}) {
  const r = await post(who, op, extra);
  expect(r.statusCode).toBe(200);
  expect(r.headers["cache-control"]).toContain("no-store");
  expect(r.body).not.toContain('"xdr"');
  return r.json<{ payments: Payment[]; balance: string; xId: string | null }>();
}
async function demo() {
  sim = new Simulator(db, now);
  registerPayments(app, {
    db,
    now,
    site: origin,
    network: sim,
    directory: sim,
    demo: sim,
    users: demoIds,
    allowedHandles: [...demoIds.keys()],
  });
  for (const [who, role] of [
    [sol, "Sol"],
    [luna, "Luna"],
    [nico, "Nico"],
  ] as const)
    expect((await post(who, "demo", { role })).statusCode).toBe(200);
}
async function bind(who: Keypair) {
  const { nonce, xId, handle, expires } = (await post(who, "link")).json<{
    nonce: string;
    xId: string;
    handle: string;
    expires: number;
  }>();
  const msg = paymentConsent(origin, who.publicKey(), xId, handle, nonce, expires);
  return state(who, "bind", {
    nonce,
    signature: Buffer.from(who.signMessage(msg)).toString("base64"),
  });
}
const input = (handle = "luna_demo") => ({ handle, decimal: "2", key: randomUUID() });
async function create(handle?: string) {
  const p = (await state(sol, "create", input(handle))).payments[0];
  if (!p) throw new Error("Missing payment");
  return p;
}
async function prepare(id: string) {
  const r = await post(sol, "prepare", { id });
  expect(r.statusCode).toBe(200);
  const { xdr, draft } = r.json<{ xdr: string; draft: Payment }>();
  const tx = new Transaction(xdr, TESTNET.passphrase);
  tx.sign(sol);
  return { id, signed: tx.toXdr(), hash: draft.hash };
}
it("keeps the normal local server disabled and gates the connected pilot before any RPC", async () => {
  configurePayments(app, config, db, now, {});
  expect(app.hasRoute({ method: "POST", url: "/payments" })).toBe(false);
  const env = {
    P2P_ENABLED: "true",
    P2P_X_BEARER: "mock",
    P2P_PILOT_WALLETS: sol.publicKey(),
    P2P_X_ACCOUNTS: '{"luna_demo":"101"}',
  };
  for (const change of [
    { P2P_PILOT_WALLETS: "" },
    { P2P_X_BEARER: "" },
    { P2P_X_ACCOUNTS: "not-json" },
    { P2P_X_ACCOUNTS: '{"bad":"900"}' },
  ])
    expect(() => {
      configurePayments(app, config, db, now, { ...env, ...change });
    }).toThrow();
  configurePayments(app, config, db, now, env);
  expect((await post(luna, "link")).statusCode).toBe(403);
  expect((await post(sol, "demo", { role: "Sol" })).statusCode).toBe(403);
  expect((await state(sol)).payments).toEqual([]);
});
it("A signs exactly one direct payment despite simultaneous submission and replay", async () => {
  await demo();
  await bind(luna);
  const { id, destination } = await create();
  expect(destination).toBe(luna.publicKey());
  expect((await post(luna, "prepare", { id })).statusCode).toBe(403);
  const { signed, hash } = await prepare(id);
  expect((await post(sol, "prepare", { id })).json<{ draft: Payment }>().draft.hash).toBe(hash);
  expect((await post(sol, "submit", { id, signed: "bad" })).json<unknown>()).toEqual({
    error: "SIGNATURE",
  });
  const send = vi.spyOn(sim, "send");
  const submit = () => post(sol, "submit", { id, signed });
  const results = await Promise.all([submit(), submit(), submit()]);
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
  expect((await submit()).statusCode).toBe(409);
  expect(send).toHaveBeenCalledTimes(1);
  expect((await state(sol)).balance).toBe("179990000");
  expect((await state(luna)).balance).toBe("20000000");
  expect((await state(luna)).payments[0]).toMatchObject({ status: "confirmed", hash });
  expect(
    db
      .prepare("SELECT status FROM payments_audit ORDER BY seq")
      .all()
      .map((r) => r.status),
  ).toEqual(["ready", "prepared", "submitting", "confirmed"]);
});
it("B keeps an invitation private and unfunded through onboarding and acceptance", async () => {
  await demo();
  const { id, status, destination } = await create("nico_demo");
  expect([status, destination]).toEqual(["invited", null]);
  expect((await state(nico)).payments).toHaveLength(0);
  await bind(luna);
  expect((await post(luna, "accept", { id })).json<unknown>()).toEqual({ error: "NOT_FOUND" });
  expect((await post(sol, "prepare", { id })).statusCode).toBe(409);
  expect((await bind(nico)).payments[0]?.id).toBe(id);
  expect((await state(nico, "accept", { id })).payments[0]).toMatchObject({
    status: "ready",
    destination: nico.publicKey(),
  });
  expect((await post(nico, "accept", { id })).statusCode).toBe(409);
  expect((await post(nico, "cancel", { id })).statusCode).toBe(403);
  expect((await state(sol)).balance).toBe("200000000");
  const { signed } = await prepare(id);
  expect((await post(nico, "submit", { id, signed })).statusCode).toBe(409);
  expect((await state(sol, "submit", { id, signed })).payments[0]?.status).toBe("confirmed");
  expect((await state(nico)).balance).toBe("20000000");
});
it("replays creation without spending lookup quota or changing a cancelled intent", async () => {
  await demo();
  const args = input();
  const p = (await state(sol, "create", args)).payments[0];
  const lookup = vi.spyOn(sim, "lookup");
  await state(sol, "cancel", { id: p?.id });
  expect((await state(sol, "create", args)).payments).toMatchObject([
    { id: p?.id, status: "cancelled" },
  ]);
  expect((await post(sol, "create", { ...args, decimal: "3" })).statusCode).toBe(409);
  for (const decimal of ["0", "0.00000001", "922337203685.4775808", "1e3"])
    expect((await post(sol, "create", { ...args, decimal })).statusCode).toBe(400);
  expect(lookup).not.toHaveBeenCalled();
});
it("reconciles a lost acknowledgement by hash without sending twice", async () => {
  await demo();
  await bind(luna);
  const { id, signed, hash } = await prepare((await create()).id);
  const send = sim.send.bind(sim);
  const sends = vi.spyOn(sim, "send").mockImplementationOnce(async (text) => {
    await send(text);
    throw new Error("timeout");
  });
  expect((await state(sol, "submit", { id, signed })).payments[0]?.status).toBe("unknown");
  expect((await post(sol, "submit", { id, signed })).statusCode).toBe(409);
  expect((await state(sol, "reconcile", { id })).payments[0]).toMatchObject({
    status: "confirmed",
    hash,
  });
  expect(sends).toHaveBeenCalledTimes(1);
});
it("refuses reassignment after signing and invalidates a prepared payment on unlink", async () => {
  await demo();
  await bind(luna);
  const { id, signed } = await prepare((await create()).id);
  vi.spyOn(sim, "lookup").mockResolvedValueOnce({ handle: "luna_demo", id: "999" });
  expect((await post(sol, "submit", { id, signed })).json<unknown>()).toEqual({
    error: "IDENTITY_CHANGED",
  });
  await state(luna, "unlink");
  await bind(luna);
  expect((await post(sol, "submit", { id, signed })).statusCode).toBe(409);
  expect((await state(sol, "reconcile", { id })).payments[0]?.status).toBe("unknown");
  time += 121;
  expect((await state(sol, "reconcile", { id })).payments[0]?.status).toBe("failed");
  expect((await state(sol)).balance).toBe("200000000");
});
it("closes the unlink race between directory lookup and dispatch", async () => {
  await demo();
  await bind(luna);
  const { id, signed } = await prepare((await create()).id);
  vi.spyOn(sim, "lookup").mockImplementationOnce(async (handle) => {
    await state(luna, "unlink");
    return { handle, id: "101" };
  });
  expect((await post(sol, "submit", { id, signed })).statusCode).toBe(409);
  expect((await state(sol)).balance).toBe("200000000");
});
