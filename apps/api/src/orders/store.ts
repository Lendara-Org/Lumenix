import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { assetAt, type SignedTransaction, type VaultAsset } from "@peep/stellar";
import { ORDER_ERRORS, type OrderError } from "./errors.ts";

export type OrderSource = "x" | "demo";

const amount = z.string().transform(BigInt).nullable();
/** The cloud tables do not have these columns before their second migration. */
const optionalText = z
  .string()
  .nullish()
  .transform((text) => text ?? null);

export const orderSchema = z
  .object({
    id: z.number(),
    source: z.enum(["x", "demo"]),
    source_id: z.string(),
    user_id: z.number(),
    vault: z.string(),
    /** The cloud tables have no such column, because there only XLM vaults are linked. */
    asset: z.enum(["XLM", "USDC"]).default("XLM"),
    owner: z.string().nullable(),
    generation: z.number().nullable(),
    nonce: amount,
    author_id: z.string().nullable(),
    payee: optionalText,
    payee_handle: optionalText,
    link_version: z.number().nullable(),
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
    /** The token that leaves the vault. */
    asset: row.asset,
    owner: row.owner,
    generation: row.generation,
    nonce: row.nonce,
    authorId: row.author_id,
    /** Address that receives a payment, or null for a swap. */
    payee: row.payee,
    payeeHandle: row.payee_handle,
    linkVersion: row.link_version,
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

export const accountSchema = z
  .object({ user_id: z.number(), contract_id: z.string(), linked_at: z.number() })
  .transform((row) => ({ userId: row.user_id, vault: row.contract_id, linkedAt: row.linked_at }));

export type LinkedAccount = z.infer<typeof accountSchema>;

export interface NewOrder {
  source: OrderSource;
  sourceId: string;
  authorId: string;
  userId: number;
  vault: string;
  amountIn: bigint;
  postedAt: number;
  /** Makes it a payment instead of a swap. */
  payee?: Payee;
}

export const payeeSchema = z.object({ handle: z.string(), address: z.string() });

export interface Payee {
  /** In lower case, without the at sign. */
  handle: string;
  address: string;
}

export interface Submission {
  sign: () => SignedTransaction;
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
  linkVault(
    wallet: string,
    xUserId: string,
    vault: string,
    generation: number,
    xHandle: string | null = null,
    stillValid?: () => boolean,
  ): void {
    const now = this.#now();
    const asset = assetAt(wallet, vault);
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      if (stillValid && !stillValid()) throw new Error("Expired link");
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
          `INSERT INTO vaults (user_id, asset, contract_id, linked_at, policy_generation)
           SELECT id, ?, ?, ?, ? FROM users WHERE wallet = ?
           ON CONFLICT (user_id, asset) DO UPDATE
             SET contract_id = excluded.contract_id, linked_at = excluded.linked_at, policy_generation=excluded.policy_generation,link_version=link_version+1
             WHERE policy_generation IS NOT excluded.policy_generation OR contract_id <> excluded.contract_id OR ? = 0`,
        )
        .run(asset, vault, now, generation, wallet, known ? 1 : 0);
      // Another X account never inherits the vault that the previous one could use.
      if (!known)
        this.#db
          .prepare(
            `UPDATE vaults SET link_version=link_version+1,linked_at=?,policy_generation=NULL
             WHERE asset<>? AND user_id=(SELECT id FROM users WHERE wallet=?)`,
          )
          .run(now, asset, wallet);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /** The bot stops obeying the X account. The vault and past orders stay. */
  unlinkX(wallet: string): void {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db
        .prepare(
          "UPDATE vaults SET link_version=link_version+1,linked_at=?,policy_generation=NULL WHERE user_id=(SELECT id FROM users WHERE wallet=?)",
        )
        .run(this.#now(), wallet);
      this.#db
        .prepare("UPDATE users SET x_user_id = NULL, x_handle = NULL WHERE wallet = ?")
        .run(wallet);
      this.#db.prepare("DELETE FROM sessions WHERE wallet=?").run(wallet);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  xUserOf(wallet: string): string | undefined {
    const row = this.#db
      .prepare("SELECT x_user_id FROM users WHERE wallet = ? AND x_user_id IS NOT NULL")
      .get(wallet);
    return row && z.object({ x_user_id: z.string() }).parse(row).x_user_id;
  }

  linkedAuthor(wallet: string) {
    const row = this.#db
      .prepare(
        `SELECT x_user_id AS id,x_handle AS handle,linked_at AS linkedAt FROM users
    JOIN vaults ON vaults.user_id=users.id WHERE wallet=? AND x_user_id IS NOT NULL AND x_handle IS NOT NULL
    AND policy_generation IS NOT NULL ORDER BY linked_at DESC`,
      )
      .get(wallet);
    return row && z.object({ id: z.string(), handle: z.string(), linkedAt: z.number() }).parse(row);
  }

  findAccount(xUserId: string, asset: VaultAsset = "XLM"): LinkedAccount | undefined {
    const row = this.#db
      .prepare(
        `SELECT user_id, contract_id, linked_at FROM vaults
         JOIN users ON users.id = vaults.user_id WHERE x_user_id = ? AND asset = ? AND policy_generation IS NOT NULL`,
      )
      .get(xUserId, asset);
    return row && accountSchema.parse(row);
  }

  /** Names a recipient for one owner. It gives no permission: the vault has its own list. */
  setPayee(wallet: string, { handle, address }: Payee): void {
    // The owner may prepare the list before linking an X account.
    this.#db
      .prepare("INSERT INTO users (wallet, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING")
      .run(wallet, this.#now());
    this.#db
      .prepare(
        `INSERT INTO payees (user_id, handle, address) SELECT id, ?, ? FROM users WHERE wallet = ?
         ON CONFLICT (user_id, handle) DO UPDATE SET address = excluded.address`,
      )
      .run(handle.toLowerCase(), address, wallet);
  }

  payees(wallet: string): Payee[] {
    return this.#db
      .prepare(
        `SELECT handle, address FROM payees JOIN users ON users.id = user_id
         WHERE wallet = ? ORDER BY handle`,
      )
      .all(wallet)
      .map((row) => payeeSchema.parse(row));
  }

  findPayee(userId: number, handle: string): Payee | undefined {
    const row = this.#db
      .prepare("SELECT handle, address FROM payees WHERE user_id = ? AND handle = ?")
      .get(userId, handle.toLowerCase());
    return row && payeeSchema.parse(row);
  }

  /** Records an order once. A repeated post returns the order it already made. */
  create(order: NewOrder): Order {
    const now = this.#now();
    this.#db
      .prepare(
        `INSERT INTO orders
           (source, source_id, user_id, vault, amount_in, posted_at, created_at, updated_at,payee,payee_handle,owner,author_id,link_version,generation,asset)
         SELECT ?,?,user_id,contract_id,?,?,?,?,?,?,wallet,x_user_id,link_version,policy_generation,asset
         FROM vaults JOIN users ON users.id=user_id
         WHERE user_id=? AND contract_id=? AND x_user_id=? AND policy_generation IS NOT NULL ON CONFLICT (source, source_id) DO NOTHING`,
      )
      .run(
        order.source,
        order.sourceId,
        order.amountIn.toString(),
        order.postedAt,
        now,
        now,
        order.payee?.address ?? null,
        order.payee?.handle ?? null,
        order.userId,
        order.vault,
        order.authorId,
      );
    const found = this.#one("source = ? AND source_id = ?", order.source, order.sourceId);
    if (!found) throw new Error("The order was not stored");
    if (
      order.source === "demo" &&
      (order.vault !== found.vault ||
        order.userId !== found.userId ||
        order.authorId !== found.authorId ||
        order.amountIn !== found.amountIn ||
        (order.payee?.address ?? null) !== found.payee)
    )
      throw new Error("Demo ID belongs to another intent");
    return found;
  }

  demoRequest(sourceId: string) {
    return this.#one("source='demo' AND source_id=?", sourceId);
  }

  demo(vault: string, sourceId?: string) {
    return sourceId
      ? this.#one("source='demo' AND vault=? AND source_id=?", vault, sourceId)
      : this.#one("source='demo' AND vault=? ORDER BY id DESC", vault);
  }

  unfinishedDemo(vault: string) {
    return this.#one(
      "source='demo' AND vault=? AND status IN ('pending','submitting','unknown') ORDER BY id",
      vault,
    );
  }

  get(id: number): Order | undefined {
    return this.#one("id = ?", id);
  }

  /** Owner-only view. Never expose signed envelopes, source IDs or link records. */
  history(wallet: string, vault: string) {
    return this.#db
      .prepare(
        `SELECT id,status,posted_at AS postedAt,amount_in AS amountIn,
     amount_out AS amountOut,tx_hash AS txHash,error,payee_handle AS payeeHandle FROM orders
     WHERE owner=? AND vault=? AND source='x' ORDER BY id DESC LIMIT 50`,
      )
      .all(wallet, vault);
  }

  latestOf(userId: number): Order | undefined {
    return this.#one(
      `user_id = ? AND EXISTS (
        SELECT 1 FROM vaults v JOIN users u ON u.id=v.user_id
        WHERE v.user_id=orders.user_id AND orders.link_version=v.link_version
        AND orders.author_id=u.x_user_id AND orders.vault=v.contract_id
        AND orders.generation=v.policy_generation
      ) ORDER BY id DESC`,
      userId,
    );
  }

  inFlight(): Order | undefined {
    return this.#one("status = 'submitting'");
  }

  unknown(): Order | undefined {
    const row = this.#one("status='unknown' ORDER BY updated_at,id");
    if (row)
      this.#db
        .prepare("UPDATE orders SET updated_at=? WHERE id=? AND status='unknown'")
        .run(this.#now(), row.id);
    return row;
  }
  nextPending(): Order | undefined {
    return this.#one("status = 'pending' ORDER BY id");
  }

  /**
   * Recheck the current authority inside the same transaction that persists the signature.
   */
  authorized(order: Order, authors?: readonly string[]): boolean {
    const current = this.#db
      .prepare(
        `SELECT x_handle FROM vaults JOIN users ON users.id=user_id
 WHERE user_id=? AND wallet=? AND contract_id=? AND x_user_id=? AND link_version=? AND policy_generation=?`,
      )
      .get(
        order.userId,
        order.owner,
        order.vault,
        order.authorId,
        order.linkVersion,
        order.generation,
      );
    return (
      !!current &&
      (!authors || authors.some((a) => a.toLowerCase() === String(current.x_handle).toLowerCase()))
    );
  }
  startSubmission(
    order: Order,
    submission: Submission,
    authors?: readonly string[],
  ): SignedTransaction | null {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      if (
        this.inFlight() ||
        this.get(order.id)?.status !== "pending" ||
        !this.authorized(order, authors) ||
        order.generation !== submission.generation ||
        this.#now() >= submission.expiresAt
      ) {
        this.#db.exec("ROLLBACK");
        return null;
      }
      const signed = submission.sign();
      this.#save(order.id, { ...submission, ...signed });
      this.#db.exec("COMMIT");
      return signed;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }
  #save(id: number, submission: Submission & SignedTransaction) {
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
    if (changes !== 1) throw new Error("Order reservation failed");
  }

  confirm(id: number, result: { amountOut: bigint; fee: bigint; ledger: number }): void {
    this.#db
      .prepare(
        `UPDATE orders SET status = 'confirmed', amount_out = ?, fee = ?, ledger = ?,
           error=NULL,updated_at = ? WHERE id = ? AND status IN ('submitting','unknown')`,
      )
      .run(result.amountOut.toString(), result.fee.toString(), result.ledger, this.#now(), id);
  }

  reject(id: number, error: OrderError): void {
    this.#close(id, "pending", "rejected", error);
  }

  fail(id: number, error: OrderError): void {
    this.#db
      .prepare(
        "UPDATE orders SET status='failed',error=?,updated_at=? WHERE id=? AND status IN ('submitting','unknown')",
      )
      .run(error, this.#now(), id);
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
