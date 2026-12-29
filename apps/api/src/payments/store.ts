import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

const bindingSchema = z.object({
  xId: z.string(),
  wallet: z.string(),
  version: z.int().positive(),
});
export interface Binding {
  xId: string;
  wallet: string;
  version: number;
}

const paymentSchema = z.object({
  id: z.string(),
  source: z.string(),
  handle: z.string(),
  xId: z.string(),
  amount: z.string(),
  destination: z.string().nullable(),
  version: z.int().nullable(),
  status: z.enum([
    "invited",
    "ready",
    "prepared",
    "submitting",
    "unknown",
    "confirmed",
    "failed",
    "cancelled",
    "expired",
  ]),
  created: z.int(),
  expires: z.int(),
  hash: z.string().nullable(),
  xdr: z.string().nullable(),
  preparedAt: z.int().nullable(),
  deadline: z.int().nullable(),
});
export type Payment = z.infer<typeof paymentSchema>;
export type Status = Payment["status"];
type Intent = Pick<Payment, "source" | "handle" | "xId" | "amount"> & { key: string };
type Change = Pick<Payment, "status"> &
  Partial<Pick<Payment, "destination" | "version" | "hash" | "xdr" | "preparedAt" | "deadline">>;

const lifetime = 7 * 86400;
const schema = `
  CREATE TABLE IF NOT EXISTS payments_bindings (
    xId TEXT NOT NULL, wallet TEXT NOT NULL, version INTEGER NOT NULL,
    bound INTEGER NOT NULL, ended INTEGER, PRIMARY KEY(xId,version)
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS payments_active_id ON payments_bindings(xId) WHERE ended IS NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS payments_active_wallet ON payments_bindings(wallet) WHERE ended IS NULL;

  CREATE TABLE IF NOT EXISTS payments_intents (
    id TEXT PRIMARY KEY, source TEXT NOT NULL, requestKey TEXT NOT NULL,
    handle TEXT NOT NULL, xId TEXT NOT NULL, amount TEXT NOT NULL,
    destination TEXT, version INTEGER,
    status TEXT NOT NULL CHECK (status IN ('invited','ready','prepared','submitting','unknown',
      'confirmed','failed','cancelled','expired')),
    created INTEGER NOT NULL, expires INTEGER NOT NULL, updated INTEGER NOT NULL,
    hash TEXT UNIQUE, xdr TEXT, preparedAt INTEGER, deadline INTEGER,
    UNIQUE(source,requestKey),
    CHECK (source <> destination),
    CHECK ((destination IS NULL) = (version IS NULL)),
    CHECK ((hash IS NULL) = (xdr IS NULL) AND (hash IS NULL) = (preparedAt IS NULL)
      AND (hash IS NULL) = (deadline IS NULL))
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS payments_one_pending ON payments_intents(source)
    WHERE status IN ('prepared','submitting','unknown');
  CREATE INDEX IF NOT EXISTS payments_recipient ON payments_intents(xId);
  CREATE INDEX IF NOT EXISTS payments_due ON payments_intents(expires) WHERE status IN ('invited','ready');

  CREATE TABLE IF NOT EXISTS payments_audit (
    seq INTEGER PRIMARY KEY, paymentId TEXT NOT NULL REFERENCES payments_intents(id),
    at INTEGER NOT NULL, previous TEXT, status TEXT NOT NULL, hash TEXT
  ) STRICT;
  CREATE TRIGGER IF NOT EXISTS payments_created AFTER INSERT ON payments_intents BEGIN
    INSERT INTO payments_audit(paymentId,at,status) VALUES(NEW.id,NEW.created,NEW.status);
  END;
  CREATE TRIGGER IF NOT EXISTS payments_transition AFTER UPDATE OF status ON payments_intents
  WHEN OLD.status <> NEW.status BEGIN
    INSERT INTO payments_audit(paymentId,at,previous,status,hash)
    VALUES(NEW.id,NEW.updated,OLD.status,NEW.status,NEW.hash);
  END;
`;

/** Testnet only. The caller authenticates wallets, verifies X proofs and validates unsigned XDR. */
export class PaymentStore {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  constructor(db: DatabaseSync, now: () => number) {
    this.#db = db;
    this.#now = now;
    db.exec(schema);
  }

  #transaction<T>(run: (now: number) => T): T {
    try {
      this.#db.exec("BEGIN IMMEDIATE");
    } catch (error) {
      // SQLITE_BUSY on another connection must never roll back that writer's transaction.
      if (error && typeof error === "object" && "errcode" in error && error.errcode === 5)
        throw new Error("BUSY");
      throw error;
    }
    try {
      const now = this.#now();
      // Prepared envelopes can leave the browser independently. Only receipt lookup can settle them.
      this.#db
        .prepare(
          `UPDATE payments_intents SET status='expired', updated=?
        WHERE status IN ('invited','ready') AND expires<=?`,
        )
        .run(now, now);
      const value = run(now);
      this.#db.exec("COMMIT");
      return value;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  binding(xId: string): Binding | null {
    const row = this.#db
      .prepare("SELECT * FROM payments_bindings WHERE xId=? AND ended IS NULL")
      .get(xId);
    return row ? bindingSchema.parse(row) : null;
  }

  byWallet(wallet: string): Binding | null {
    const row = this.#db
      .prepare("SELECT * FROM payments_bindings WHERE wallet=? AND ended IS NULL")
      .get(wallet);
    return row ? bindingSchema.parse(row) : null;
  }

  bind(xId: string, wallet: string): Binding {
    return this.#transaction((now) => {
      // An unlink disables receipt, but never makes an identity available to another wallet.
      const last = this.#db
        .prepare(
          `SELECT * FROM payments_bindings
        WHERE xId=? OR wallet=? ORDER BY version DESC LIMIT 1`,
        )
        .get(xId, wallet);
      if (last && (last.xId !== xId || last.wallet !== wallet)) throw new Error("CONFLICT");
      if (last?.ended === null) return bindingSchema.parse(last);
      const version = last ? bindingSchema.parse(last).version + 1 : 1;
      this.#db
        .prepare("INSERT INTO payments_bindings(xId,wallet,version,bound) VALUES(?,?,?,?)")
        .run(xId, wallet, version, now);
      return { xId, wallet, version };
    });
  }

  unbind(wallet: string): void {
    this.#transaction((now) => {
      this.#db
        .prepare("UPDATE payments_bindings SET ended=? WHERE wallet=? AND ended IS NULL")
        .run(now, wallet);
      this.#db
        .prepare(
          `UPDATE payments_intents SET updated=?,
        status=CASE status WHEN 'ready' THEN 'cancelled' ELSE 'unknown' END
        WHERE destination=? AND status IN ('ready','prepared')`,
        )
        .run(now, wallet);
    });
  }

  previous(source: string, key: string) {
    const row = this.#db
      .prepare("SELECT * FROM payments_intents WHERE source=? AND requestKey=?")
      .get(source, key);
    return row ? paymentSchema.parse(row) : null;
  }

  create(input: Intent): Payment {
    return this.#transaction((now) => {
      const { source, handle, xId, amount, key } = input;
      const prior = this.previous(source, key);
      if (prior) {
        if (prior.xId !== xId || prior.handle !== handle || prior.amount !== amount)
          throw new Error("CONFLICT");
        return prior;
      }
      if (!key || !/^[1-9][0-9]{0,18}$/.test(amount) || BigInt(amount) > (1n << 63n) - 1n)
        throw new Error("CONFLICT");
      const recipient = this.binding(xId);
      if (recipient?.wallet === source) throw new Error("FORBIDDEN");
      const row = this.#db
        .prepare(
          `INSERT INTO payments_intents
        (id,source,requestKey,handle,xId,amount,destination,version,status,created,updated,expires)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`,
        )
        .get(
          randomBytes(16).toString("hex"),
          source,
          key,
          handle,
          xId,
          amount,
          recipient?.wallet ?? null,
          recipient?.version ?? null,
          recipient ? "ready" : "invited",
          now,
          now,
          now + lifetime,
        );
      return paymentSchema.parse(row);
    });
  }

  #visible(id: string, wallet: string): Payment {
    const row = this.#db
      .prepare(
        `SELECT * FROM payments_intents WHERE id=? AND
      (source=? OR xId=(SELECT xId FROM payments_bindings WHERE wallet=? AND ended IS NULL))`,
      )
      .get(id, wallet, wallet);
    if (!row) throw new Error("NOT_FOUND");
    return paymentSchema.parse(row);
  }

  get(id: string, wallet: string): Payment {
    return this.#transaction(() => this.#visible(id, wallet));
  }

  list(wallet: string): Payment[] {
    return this.#transaction(() =>
      this.#db
        .prepare(
          `SELECT * FROM payments_intents WHERE
      source=? OR xId=(SELECT xId FROM payments_bindings WHERE wallet=? AND ended IS NULL)
      ORDER BY created DESC, rowid DESC`,
        )
        .all(wallet, wallet)
        .map((row) => paymentSchema.parse(row)),
    );
  }

  #change(payment: Payment, change: Change, now: number): Payment {
    const next = { ...payment, ...change };
    const row = this.#db
      .prepare(
        `UPDATE payments_intents
      SET status=?,updated=?,destination=?,version=?,hash=?,xdr=?,preparedAt=?,deadline=?
      WHERE id=? AND status=? AND hash IS ? RETURNING *`,
      )
      .get(
        next.status,
        now,
        next.destination,
        next.version,
        next.hash,
        next.xdr,
        next.preparedAt,
        next.deadline,
        payment.id,
        payment.status,
        payment.hash,
      );
    if (!row) throw new Error("CONFLICT");
    return paymentSchema.parse(row);
  }

  accept(id: string, wallet: string): Payment {
    return this.#transaction((now) => {
      const p = this.#visible(id, wallet);
      const binding = this.byWallet(wallet);
      if (wallet === p.source || binding?.xId !== p.xId) throw new Error("FORBIDDEN");
      if (p.status === "expired") throw new Error("EXPIRED");
      if (p.status !== "invited") throw new Error("CONFLICT");
      return this.#change(
        p,
        { status: "ready", destination: wallet, version: binding.version },
        now,
      );
    });
  }

  #owned(id: string, source: string): Payment {
    const p = this.#visible(id, source);
    if (p.source !== source) throw new Error("FORBIDDEN");
    if (p.status === "expired") throw new Error("EXPIRED");
    return p;
  }

  #requireBinding(p: Payment) {
    const current = this.binding(p.xId);
    if (current?.wallet !== p.destination || current.version !== p.version)
      throw new Error("STALE");
  }

  cancel(id: string, source: string): Payment {
    return this.#transaction((now) => {
      const p = this.#owned(id, source);
      if (p.status !== "invited" && p.status !== "ready") throw new Error("CONFLICT");
      return this.#change(p, { status: "cancelled" }, now);
    });
  }

  prepare(id: string, source: string, xdr: string, hash: string, deadline: number): Payment {
    return this.#transaction((now) => {
      const p = this.#owned(id, source);
      if (p.status !== "ready") throw new Error("CONFLICT");
      this.#requireBinding(p);
      if (!Number.isSafeInteger(deadline) || deadline <= now || deadline > p.expires)
        throw new Error("EXPIRED");
      if (
        !xdr ||
        !/^[a-f0-9]{64}$/.test(hash) ||
        this.#db.prepare("SELECT 1 FROM payments_intents WHERE hash=?").get(hash)
      )
        throw new Error("CONFLICT");
      if (
        this.#db
          .prepare(
            `SELECT 1 FROM payments_intents WHERE source=?
        AND status IN ('prepared','submitting','unknown')`,
          )
          .get(source)
      )
        throw new Error("BUSY");
      return this.#change(p, { status: "prepared", hash, xdr, preparedAt: now, deadline }, now);
    });
  }

  submitting(id: string, source: string, hash: string): Payment {
    return this.#transaction((now) => {
      const p = this.#owned(id, source);
      if (p.status !== "prepared" || p.hash !== hash) throw new Error("CONFLICT");
      this.#requireBinding(p);
      if (p.deadline === null || p.deadline <= now) throw new Error("EXPIRED");
      return this.#change(p, { status: "submitting" }, now);
    });
  }

  /** Only called by the server's receipt verifier. An unknown result keeps the sender locked. */
  settle(hash: string, result: "confirmed" | "failed" | "unknown"): Payment {
    return this.#transaction((now) => {
      const row = this.#db.prepare("SELECT * FROM payments_intents WHERE hash=?").get(hash);
      if (!row) throw new Error("NOT_FOUND");
      const p = paymentSchema.parse(row);
      if (p.status === result) return p;
      if (p.status !== "prepared" && p.status !== "submitting" && p.status !== "unknown")
        throw new Error("CONFLICT");
      return this.#change(p, { status: result }, now);
    });
  }
}
