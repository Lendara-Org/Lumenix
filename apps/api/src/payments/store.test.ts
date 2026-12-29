import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../database.ts";
import { PaymentStore } from "./store.ts";

const start = 1_800_000_000;
const week = 7 * 86400;
const source = "GSOL";
const wallet = "GLUNA";
const xId = "2137640897680740428";
const intent = { source, handle: "luna_demo", xId, amount: "25000001", key: "one" };
const hash = "a".repeat(64);
const otherHash = "b".repeat(64);
const xdr = "unsigned-fixture";

let db: DatabaseSync;
let store: PaymentStore;
let time: number;
beforeEach(() => {
  time = start;
  db = new DatabaseSync(":memory:");
  store = new PaymentStore(db, () => time);
});
afterEach(() => {
  db.close();
});

function ready() {
  store.bind(xId, wallet);
  return store.create(intent);
}

function prepare(id: string, txHash = hash) {
  return store.prepare(id, source, xdr, txHash, time + 60);
}

describe("PaymentStore: identity and permissions", () => {
  it("keeps a permanent one-to-one identity history and increments versions only on a fresh link", () => {
    const first = store.bind(xId, wallet);
    expect(first).toEqual({ xId, wallet, version: 1 });
    expect(store.bind(xId, wallet)).toEqual(first);
    expect(store.byWallet(wallet)).toEqual(first);
    expect(store.binding(xId)).toEqual(first);
    expect(() => store.bind(xId, source)).toThrow("CONFLICT");
    expect(() => store.bind("999", wallet)).toThrow("CONFLICT");
    expect(() => store.create({ ...intent, source: wallet })).toThrow("FORBIDDEN");
    store.unbind(wallet);
    expect(store.byWallet(wallet)).toBeNull();
    expect(store.binding(xId)).toBeNull();
    expect(() => store.bind(xId, source)).toThrow("CONFLICT");
    expect(() => store.bind("999", wallet)).toThrow("CONFLICT");
    expect(store.bind(xId, wallet)).toEqual({ ...first, version: 2 });
  });

  it("requires separate recipient acceptance, hides invitations from strangers and refuses role swaps", () => {
    const p = store.create(intent);
    expect(p).toMatchObject({ status: "invited", destination: null, version: null, hash: null });
    expect(p.id).toMatch(/^[a-f0-9]{32}$/);
    expect(store.list(source)).toEqual([p]);
    expect(store.list(wallet)).toEqual([]);
    store.bind("999", "GOTHER");
    expect(() => store.get(p.id, "GOTHER")).toThrow("NOT_FOUND");
    expect(() => store.accept(p.id, "GOTHER")).toThrow("NOT_FOUND");
    expect(() => store.accept(p.id, source)).toThrow("FORBIDDEN");
    expect(() => prepare(p.id)).toThrow("CONFLICT");
    store.bind(xId, wallet);
    expect(store.list(wallet)).toEqual([p]);
    expect(store.create(intent)).toEqual(p);
    expect(() => store.cancel(p.id, wallet)).toThrow("FORBIDDEN");
    const accepted = store.accept(p.id, wallet);
    expect(accepted).toEqual({ ...p, destination: wallet, version: 1, status: "ready" });
    expect(() => store.accept(p.id, wallet)).toThrow("CONFLICT");
    expect(() => store.prepare(p.id, wallet, xdr, hash, time + 60)).toThrow("FORBIDDEN");
    prepare(p.id);
    expect(() => store.submitting(p.id, wallet, hash)).toThrow("FORBIDDEN");
    store.unbind(wallet);
    expect(store.list(wallet)).toEqual([]);
    expect(() => store.get(p.id, wallet)).toThrow("NOT_FOUND");
    expect(store.get(p.id, source)).toMatchObject({ status: "unknown", hash });
  });

  it("never revives an old authorization on relink, even to the same address", () => {
    const p = ready();
    const q = store.create({ ...intent, key: "two" });
    prepare(p.id);
    store.unbind(wallet);
    store.bind(xId, wallet);
    expect(store.get(q.id, source).status).toBe("cancelled");
    expect(() => prepare(q.id)).toThrow("CONFLICT");
    expect(() => store.submitting(p.id, source, hash)).toThrow("CONFLICT");
    const fresh = store.create({ ...intent, key: "fresh" });
    expect(fresh.version).toBe(2);
    expect(() => prepare(fresh.id, otherHash)).toThrow("BUSY");
    expect(store.settle(hash, "confirmed").version).toBe(1);
    expect(prepare(fresh.id, otherHash).version).toBe(2);
  });

  it("revalidates identity, address and version before preparing and before submitting", () => {
    const { id } = ready();
    db.exec("UPDATE payments_bindings SET version=2");
    expect(() => prepare(id)).toThrow("STALE");
    db.exec("UPDATE payments_bindings SET version=1");
    prepare(id);
    db.exec("UPDATE payments_bindings SET wallet='GOTHER'");
    expect(() => store.submitting(id, source, hash)).toThrow("STALE");
    db.exec("UPDATE payments_bindings SET wallet='GLUNA', xId='999'");
    expect(() => store.submitting(id, source, hash)).toThrow("STALE");
  });
});

describe("PaymentStore: intent lifetime and replay", () => {
  it("binds the key to all terms per sender, including the original X ID and exact stroops", () => {
    const original = store.create(intent);
    expect(store.create(intent)).toEqual(original);
    for (const changed of [{ xId: "999" }, { handle: "other" }, { amount: "1" }])
      expect(() => store.create({ ...intent, ...changed })).toThrow("CONFLICT");
    expect(store.create({ ...intent, source: "GOTHER" }).id).not.toBe(original.id);
    const cancelled = store.cancel(original.id, source);
    expect(cancelled.status).toBe("cancelled");
    expect(store.create(intent)).toEqual(cancelled);
    expect(() => store.cancel(original.id, source)).toThrow("CONFLICT");
    store.bind(xId, wallet);
    expect(() => store.accept(original.id, wallet)).toThrow("CONFLICT");
    const direct = store.create({ ...intent, key: "fresh" });
    expect(store.cancel(direct.id, source).status).toBe("cancelled");
  });

  it("stores canonical positive int64 amounts without rounding", () => {
    for (const amount of ["0", "-1", "0.5", "01", "9223372036854775808"])
      expect(() => store.create({ ...intent, amount })).toThrow("CONFLICT");
    const amount = "9223372036854775807";
    expect(store.create({ ...intent, amount }).amount).toBe(amount);
  });

  it("expires at exactly seven days, without extending the deadline on acceptance", () => {
    const a = store.create(intent);
    const b = store.create({ ...intent, key: "two" });
    store.bind(xId, wallet);
    time += week - 1;
    expect(store.accept(a.id, wallet).expires).toBe(start + week);
    expect(() => prepare(a.id)).toThrow("EXPIRED");
    time++;
    expect(() => store.accept(b.id, wallet)).toThrow("EXPIRED");
    expect(() => prepare(a.id)).toThrow("EXPIRED");
    expect(() => store.cancel(b.id, source)).toThrow("EXPIRED");
    expect(store.list(source).map((p) => p.status)).toEqual(["expired", "expired"]);
    expect(store.create(intent).status).toBe("expired");
  });

  it("does not time out a prepared envelope whose inclusion is still uncertain", () => {
    const { id } = ready();
    expect(() => store.prepare(id, source, xdr, hash, start)).toThrow("EXPIRED");
    expect(() => prepare(id, "malformed")).toThrow("CONFLICT");
    const prepared = prepare(id);
    expect(prepared).toMatchObject({ preparedAt: start, deadline: start + 60, xdr, hash });
    time += week;
    expect(store.get(id, source)).toEqual(prepared);
    expect(() => store.submitting(id, source, hash)).toThrow("EXPIRED");
    expect(store.settle(hash, "failed")).toMatchObject({ status: "failed", hash });
    expect(() => store.settle(hash, "confirmed")).toThrow("CONFLICT");
  });

  it("keeps a single pending signature per sender and an immutable hash through reconciliation", () => {
    const { id } = ready();
    const next = store.create({ ...intent, key: "two" });
    const other = store.create({ ...intent, source: "GOTHER" });
    prepare(id);
    expect(() => prepare(id)).toThrow("CONFLICT");
    expect(() => prepare(next.id, otherHash)).toThrow("BUSY");
    expect(() => store.prepare(other.id, other.source, xdr, hash, time + 60)).toThrow("CONFLICT");
    expect(store.prepare(other.id, other.source, xdr, "c".repeat(64), time + 60).status).toBe(
      "prepared",
    );
    expect(() => store.cancel(id, source)).toThrow("CONFLICT");
    expect(() => store.submitting(id, source, otherHash)).toThrow("CONFLICT");
    expect(store.submitting(id, source, hash).status).toBe("submitting");
    expect(() => prepare(next.id, otherHash)).toThrow("BUSY");
    expect(() => store.submitting(id, source, hash)).toThrow("CONFLICT");
    expect(() => store.settle(otherHash, "confirmed")).toThrow("NOT_FOUND");
    const unknown = store.settle(hash, "unknown");
    expect(store.settle(hash, "unknown")).toEqual(unknown);
    expect(() => prepare(next.id, otherHash)).toThrow("BUSY");
    expect(() => store.submitting(id, source, hash)).toThrow("CONFLICT");
    const terminal = store.settle(hash, "confirmed");
    expect(terminal).toMatchObject({ status: "confirmed", hash, id });
    expect(store.create(intent)).toEqual(terminal);
    expect(store.settle(hash, "confirmed")).toEqual(terminal);
    expect(() => store.settle(hash, "unknown")).toThrow("CONFLICT");
    expect(() => prepare(next.id, hash)).toThrow("CONFLICT");
    expect(prepare(next.id, otherHash).hash).toBe(otherHash);
    const audit = db
      .prepare("SELECT status,hash FROM payments_audit WHERE paymentId=? ORDER BY seq")
      .all(id);
    expect(audit).toEqual([
      { status: "ready", hash: null },
      { status: "prepared", hash },
      { status: "submitting", hash },
      { status: "unknown", hash },
      { status: "confirmed", hash },
    ]);
  });
});

describe("PaymentStore: SQLite boundaries", () => {
  it("rolls back a state change if its audit entry cannot be persisted", () => {
    const payment = ready();
    db.exec(`CREATE TEMP TRIGGER reject_audit BEFORE INSERT ON payments_audit
      BEGIN SELECT RAISE(ABORT,'audit unavailable'); END;`);
    expect(() => prepare(payment.id)).toThrow("audit unavailable");
    expect(store.get(payment.id, source)).toEqual(payment);
  });

  it("serializes competing connections, survives restart and leaves swap tables alone", () => {
    const dir = mkdtempSync(join(tmpdir(), "peep-payments-"));
    const path = join(dir, "test.db");
    const first = openDatabase(path);
    const second = new DatabaseSync(path);
    try {
      first.exec("INSERT INTO users(wallet,created_at) VALUES('GSOL',10)");
      const original = first.prepare("PRAGMA user_version").get();
      const one = new PaymentStore(first, () => time);
      const two = new PaymentStore(second, () => time);
      one.bind(xId, wallet);
      const a = one.create(intent);
      expect(two.create(intent)).toEqual(a);
      const b = two.create({ ...intent, key: "second" });
      first.exec("BEGIN IMMEDIATE");
      expect(() => two.prepare(b.id, source, xdr, otherHash, time + 90)).toThrow("BUSY");
      first.exec("COMMIT");
      one.prepare(a.id, source, xdr, hash, time + 90);
      expect(() => two.prepare(b.id, source, xdr, otherHash, time + 90)).toThrow("BUSY");
      const pending = two.submitting(a.id, source, hash);
      expect(() => one.submitting(a.id, source, hash)).toThrow("CONFLICT");
      first.close();
      second.close();
      const reopened = openDatabase(path);
      try {
        const recovered = new PaymentStore(reopened, () => time);
        expect(recovered.get(a.id, source)).toEqual(pending);
        expect(recovered.settle(hash, "confirmed").hash).toBe(hash);
        expect(reopened.prepare("PRAGMA user_version").get()).toEqual(original);
        expect(reopened.prepare("SELECT wallet FROM users").all()).toEqual([{ wallet: source }]);
        expect(reopened.prepare("SELECT * FROM orders").all()).toEqual([]);
      } finally {
        reopened.close();
      }
    } finally {
      if (first.isOpen) first.close();
      if (second.isOpen) second.close();
      rmSync(dir, { recursive: true });
    }
  });
});
