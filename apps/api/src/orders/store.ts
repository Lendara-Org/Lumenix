import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { SignedTransaction } from "@peep/stellar";
import { ORDER_ERRORS, type OrderError } from "./errors.ts";

export type OrderSource = "x" | "demo";

const amount = z.string().transform(BigInt).nullable();

const orderSchema = z
  .object({
    id: z.number(),
    source: z.enum(["x", "demo"]),
    source_id: z.string(),
    user_id: z.number(),
    vault: z.string(),
    amount_in: z.string().transform(BigInt),
    posted_at: z.number(),
    status: z.enum(["pending", "submitting", "confirmed", "failed", "rejected", "unknown"]),
    quoted_out: amount,
    min_out: amount,
    tx_hash: z.string().nullable(),
    tx_xdr: z.string().nullable(),
    tx_expires_at: z.number().nullable(),
    submitted_at: z.number().nullable(),
    amount_out: amount,
    fee: amount,
    ledger: z.number().nullable(),
    error: z
      .string()
      .refine((code): code is OrderError => Object.hasOwn(ORDER_ERRORS, code))
      .nullable(),
  })
  .transform((row) => ({
    id: row.id,
    source: row.source,
    sourceId: row.source_id,
    userId: row.user_id,
    vault: row.vault,
    amountIn: row.amount_in,
    postedAt: row.posted_at,
    status: row.status,
    quotedOut: row.quoted_out,
    minOut: row.min_out,
    txHash: row.tx_hash,
    txXdr: row.tx_xdr,
    txExpiresAt: row.tx_expires_at,
    submittedAt: row.submitted_at,
    amountOut: row.amount_out,
    fee: row.fee,
    ledger: row.ledger,
    error: row.error,
  }));

export type Order = z.infer<typeof orderSchema>;

const accountSchema = z
  .object({ user_id: z.number(), contract_id: z.string(), linked_at: z.number() })
  .transform((row) => ({ userId: row.user_id, vault: row.contract_id, linkedAt: row.linked_at }));

export type LinkedAccount = z.infer<typeof accountSchema>;

export interface NewOrder {
  source: OrderSource;
  sourceId: string;
  userId: number;
  vault: string;
  amountIn: bigint;
  postedAt: number;
}

export interface Submission extends SignedTransaction {
  quotedOut: bigint;
  minOut: bigint;
  generation: number;
  nonce: bigint;
  expiresAt: number;
}

/** The X account already gives orders to another wallet's vault. */
export class XAccountTaken extends Error {}

/** Every change of status goes through here, and only from the expected status. */
export class OrderStore {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  /** `now` returns Unix seconds. */
  constructor(db: DatabaseSync, now: () => number) {
    this.#db = db;
    this.#now = now;
  }

  /** Refuses an X account that another wallet already uses. */
  linkVault(wallet: string, xUserId: string, vault: string, xHandle: string | null = null): void {
    const now = this.#now();
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const taken = this.#db
        .prepare("SELECT 1 FROM users WHERE x_user_id = ? AND wallet <> ?")
        .get(xUserId, wallet);
      if (taken) throw new XAccountTaken();
      const known = this.#db
        .prepare("SELECT 1 FROM users WHERE x_user_id = ? AND wallet = ?")
        .get(xUserId, wallet);
      this.#db
        .prepare(
          `INSERT INTO users (wallet, x_user_id, x_handle, created_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (wallet) DO UPDATE
             SET x_user_id = excluded.x_user_id, x_handle = excluded.x_handle`,
        )
        .run(wallet, xUserId, xHandle, now);
      // The date is kept only if nothing changed, so older posts of a new
      // account can never run.
      this.#db
        .prepare(
          `INSERT INTO vaults (user_id, contract_id, linked_at)
           SELECT id, ?, ? FROM users WHERE wallet = ?
           ON CONFLICT (user_id) DO UPDATE
             SET contract_id = excluded.contract_id, linked_at = excluded.linked_at
             WHERE contract_id <> excluded.contract_id OR ? = 0`,
        )
        .run(vault, now, wallet, known ? 1 : 0);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /** The bot stops obeying the X account. The vault and past orders stay. */
  unlinkX(wallet: string): void {
    this.#db
      .prepare("UPDATE users SET x_user_id = NULL, x_handle = NULL WHERE wallet = ?")
      .run(wallet);
  }

  xUserOf(wallet: string): string | undefined {
    const row = this.#db
      .prepare("SELECT x_user_id FROM users WHERE wallet = ? AND x_user_id IS NOT NULL")
      .get(wallet);
    return row && z.object({ x_user_id: z.string() }).parse(row).x_user_id;
  }

  findAccount(xUserId: string): LinkedAccount | undefined {
    const row = this.#db
      .prepare(
        `SELECT user_id, contract_id, linked_at FROM vaults
         JOIN users ON users.id = vaults.user_id WHERE x_user_id = ?`,
      )
      .get(xUserId);
    return row && accountSchema.parse(row);
  }

  /** Records an order once. A repeated post returns the order it already made. */
  create(order: NewOrder): Order {
    const now = this.#now();
    this.#db
      .prepare(
        `INSERT INTO orders
           (source, source_id, user_id, vault, amount_in, posted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (source, source_id) DO NOTHING`,
      )
      .run(
        order.source,
        order.sourceId,
        order.userId,
        order.vault,
        order.amountIn.toString(),
        order.postedAt,
        now,
        now,
      );
    const found = this.#one("source = ? AND source_id = ?", order.source, order.sourceId);
    if (!found) throw new Error("The order was not stored");
    return found;
  }

  get(id: number): Order | undefined {
    return this.#one("id = ?", id);
  }

  latestOf(userId: number): Order | undefined {
    return this.#one("user_id = ? ORDER BY id DESC", userId);
  }

  inFlight(): Order | undefined {
    return this.#one("status = 'submitting'");
  }

  nextPending(): Order | undefined {
    return this.#one("status = 'pending' ORDER BY id");
  }

  /**
   * Saves the signed transaction before it is sent. Returns false when another
   * worker got there first; then the transaction must not be sent.
   */
  startSubmission(id: number, submission: Submission): boolean {
    const now = this.#now();
    const { changes } = this.#db
      .prepare(
        `UPDATE orders SET status = 'submitting', quoted_out = ?, min_out = ?, generation = ?,
           nonce = ?, tx_hash = ?, tx_xdr = ?, tx_expires_at = ?, submitted_at = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'
           AND NOT EXISTS (SELECT 1 FROM orders WHERE status = 'submitting')`,
      )
      .run(
        submission.quotedOut.toString(),
        submission.minOut.toString(),
        submission.generation,
        submission.nonce.toString(),
        submission.hash,
        submission.xdr,
        submission.expiresAt,
        now,
        now,
        id,
      );
    return changes === 1;
  }

  confirm(id: number, result: { amountOut: bigint; fee: bigint; ledger: number }): void {
    this.#db
      .prepare(
        `UPDATE orders SET status = 'confirmed', amount_out = ?, fee = ?, ledger = ?,
           updated_at = ? WHERE id = ? AND status = 'submitting'`,
      )
      .run(result.amountOut.toString(), result.fee.toString(), result.ledger, this.#now(), id);
  }

  reject(id: number, error: OrderError): void {
    this.#close(id, "pending", "rejected", error);
  }

  fail(id: number, error: OrderError): void {
    this.#close(id, "submitting", "failed", error);
  }

  markUnknown(id: number): void {
    this.#close(id, "submitting", "unknown", "UNVERIFIED");
  }

  #close(id: number, from: Order["status"], to: Order["status"], error: OrderError): void {
    this.#db
      .prepare(
        "UPDATE orders SET status = ?, error = ?, updated_at = ? WHERE id = ? AND status = ?",
      )
      .run(to, error, this.#now(), id, from);
  }

  #one(where: string, ...values: (string | number)[]): Order | undefined {
    const row = this.#db.prepare(`SELECT * FROM orders WHERE ${where} LIMIT 1`).get(...values);
    return row && orderSchema.parse(row);
  }
}
