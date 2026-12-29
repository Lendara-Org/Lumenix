import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { escrowConsent, type Trial, type EscrowStep } from "@peep/shared";
import { loadConfig } from "../config.ts";
import { openDatabase } from "../database.ts";
import { buildServer } from "../server.ts";
import { AuthStore } from "../auth/store.ts";
import { PaymentStore } from "./store.ts";
import { Simulator } from "./simulator.ts";
import { registerEscrow } from "./escrow.ts";
import { executeLocal, type Invocation } from "./twHost.ts";

const site = "http://127.0.0.1:5193";
const sol = Keypair.random(),
  nico = Keypair.random(),
  luna = Keypair.random();
const sessions = new Map<Keypair, string>();
let db: ReturnType<typeof openDatabase>, app: ReturnType<typeof buildServer>, store: PaymentStore;
const now = () => 1800000000;
// CI exercises API and SDK independently of the optional upstream build.
// pnpm test:escrow runs the same assertions against the actual pinned Wasm.
function stub({ trial, op, now }: Invocation) {
  const released = op === "release";
  return {
    snapshot: "private state",
    report: {
      sender: op === "create" ? "200000000" : "180000000",
      held: released || op === "create" ? "0" : "20000000",
      net: released ? "19940000" : "0",
      fee: released ? "60000" : "0",
      receiver: trial.receiver,
      asset: StrKey.encodeContract(new Uint8Array(32)),
      milestones: trial.receiver ? 1 : 0,
      approved:
        op === "expire"
          ? (trial.report?.approved ?? 0)
          : ["approve", "claim", "release"].includes(op)
            ? 1
            : 0,
      released,
      time: now,
      blocked: op === "expire" ? [25, 5] : op === "claim" ? [2] : [],
    },
  };
}
const execute = vi.fn((input: Invocation) =>
  executeLocal(input, process.env.PEEP_TEST_WASM === "1" ? undefined : stub),
);
beforeEach(() => {
  db = openDatabase(":memory:");
  app = buildServer(loadConfig({ PUBLIC_APP_URL: site }), { db, now });
  const auth = new AuthStore(db, now),
    sim = new Simulator(db, now);
  store = new PaymentStore(db, now);
  for (const [key, name] of [
    [luna, "Luna"],
    [sol, "Sol"],
    [nico, "Nico"],
  ] as const) {
    sim.register(key.publicKey(), name);
    sessions.set(key, "peep_session=" + auth.createSession(key.publicKey()));
  }
  store.bind("101", luna.publicKey());
  registerEscrow(app, { db, sim, site, now }, execute);
});
afterEach(async () => {
  await app.close();
  db.close();
});
function post(key: Keypair, payload: object, origin = site) {
  return app.inject({
    method: "POST",
    url: "/local-escrow",
    payload,
    headers: { origin, cookie: sessions.get(key) ?? "" },
  });
}
const read = { op: "read", invite: null };
async function view(key = sol) {
  const r = await post(key, read);
  expect(r.statusCode).toBe(200);
  expect(r.body).not.toContain("snapshot");
  return r.json<Trial>();
}
function signed(key: Keypair, t: Trial, op: EscrowStep = t.next, invite: string | null = null) {
  const amount = "20000000";
  const msg = escrowConsent(site, key.publicKey(), t, op, amount, invite);
  return { op, amount, invite, signature: Buffer.from(key.signMessage(msg)).toString("base64") };
}
async function step(key: Keypair, t: Trial, op: EscrowStep = t.next, invite: string | null = null) {
  const r = await post(key, signed(key, t, op, invite));
  expect(r.statusCode, r.body).toBe(200);
  return r.json<Trial>();
}
async function fund() {
  return step(sol, await step(sol, await view()));
}
async function join() {
  const t = await fund();
  expect(t.report?.receiver).toBeNull();
  expect((await post(nico, read)).statusCode).toBe(403);
  expect((await post(nico, signed(nico, t, "accept", t.invite))).statusCode).toBe(403);
  store.bind("202", nico.publicKey());
  expect((await post(nico, signed(nico, t, "accept", "b".repeat(64)))).statusCode).toBe(403);
  expect((await post(luna, signed(luna, t, "accept", t.invite))).statusCode).toBe(403);
  return step(nico, t, "accept", t.invite);
}
it("requires a fresh signature over amount, origin and revision, and serializes duplicate funding", async () => {
  const t = await view();
  const body = signed(sol, t);
  expect((await post(sol, body, "https://example.org")).statusCode).toBe(403);
  expect((await post(sol, { ...body, amount: "1" })).statusCode).toBe(403);
  expect((await post(sol, { ...body, receiver: nico.publicKey() })).statusCode).toBe(400);
  expect((await post(sol, { ...body, signature: signed(luna, t).signature })).statusCode).toBe(403);
  const created = await step(sol, t);
  const attempts = await Promise.all([
    post(sol, signed(sol, created)),
    post(sol, signed(sol, created)),
  ]);
  expect(attempts.filter((r) => r.statusCode === 200)).toHaveLength(1);
  expect((await view()).report?.held).toBe("20000000");
});
it("preserves the previous snapshot if a host returns inconsistent balances", async () => {
  const t = await step(sol, await view());
  execute.mockImplementationOnce((input) =>
    Promise.resolve({ ...stub(input), report: { ...stub(input).report, held: "0" } }),
  );
  expect((await post(sol, signed(sol, t))).statusCode).toBe(503);
  expect(await view()).toEqual(t);
  expect((await step(sol, t)).report?.held).toBe("20000000");
});
it("requires assignment, approval, receiver request and release, with one payout", async () => {
  const joined = await join();
  expect(joined.invite).toBeNull();
  expect((await post(nico, signed(nico, joined))).statusCode).toBe(403);
  const assigned = await step(sol, joined);
  expect(assigned.report?.receiver).toBe(nico.publicKey());
  expect((await post(luna, signed(luna, assigned, "release"))).statusCode).toBe(403);
  const approved = await step(luna, assigned);
  const requested = await step(nico, approved);
  expect(requested.report?.blocked).toEqual([2]);
  expect(requested.report?.net).toBe("0");
  expect((await post(nico, signed(nico, requested))).statusCode).toBe(403);
  const final = await step(luna, requested);
  expect(final.report).toMatchObject({ released: true, held: "0", net: "19940000", fee: "60000" });
  expect((await post(luna, signed(luna, requested))).statusCode).toBe(403);
  expect((await step(sol, final)).next).toBe("create");
  expect(store.binding("202")).toBeNull();
});
it("stops even if the same address is linked again after assignment", async () => {
  const t = await step(sol, await join());
  store.unbind(nico.publicKey());
  expect(() => store.bind("202", Keypair.random().publicKey())).toThrow();
  store.bind("202", nico.publicKey());
  expect((await post(luna, signed(luna, t))).statusCode).toBe(409);
  expect(await view()).toEqual(t);
});
it("verifies that an approved but unreleased milestone still cannot be refunded by timeout", async () => {
  const t = await step(luna, await step(sol, await join()));
  const blocked = await step(sol, t, "expire");
  expect(blocked.report).toMatchObject({
    receiver: nico.publicKey(),
    approved: 1,
    held: "20000000",
    blocked: [25, 5],
  });
  expect((await post(nico, signed(nico, t))).statusCode).toBe(403);
});
it("does not treat expiry or a discarded simulation as recovery", async () => {
  const t = await fund();
  const blocked = await step(sol, t, "expire");
  expect(blocked.report).toMatchObject({
    held: "20000000",
    sender: "180000000",
    blocked: [25, 5],
    time: t.expires + 1,
  });
  expect((await post(nico, { ...read, invite: t.invite })).statusCode).toBe(403);
  const fresh = await step(sol, blocked);
  expect(fresh.contract).not.toBe(t.contract);
  expect((await post(sol, signed(sol, t, "expire"))).statusCode).toBe(403);
});
