import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Post } from "./client.ts";

const DAY = 86_400;

/** What happens next with the reply to a mention. */
export type NextReply = { orderId: number } | { text: string } | null;

const latestSchema = z.object({ id: z.string(), posted_at: z.number() });
const waitingSchema = z.object({ original_id: z.string(), order_id: z.number() });
const readySchema = z.object({ original_id: z.string(), post_id: z.string(), reply: z.string() });

/**
 * Remembers each mention once and the reply it is owed. A reply is marked as
 * sending before it leaves, so after a crash it is lost rather than repeated.
 */
export class MentionStore {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  /** `now` returns Unix seconds. */
  constructor(db: DatabaseSync, now: () => number) {
    this.#db = db;
    this.#now = now;
  }

  /** The point to read from. Post ids grow with time, but as text they need their length. */
  latest(): { id: string; postedAt: number } | undefined {
    const row = this.#db
      .prepare(
        `SELECT post_id AS id, posted_at FROM (SELECT post_id,posted_at FROM mentions UNION ALL SELECT post_id,posted_at FROM x_cursor)
         ORDER BY length(post_id) DESC, post_id DESC LIMIT 1`,
      )
      .get();
    if (!row) return undefined;
    const { id, posted_at: postedAt } = latestSchema.parse(row);
    return { id, postedAt };
  }

  has(originalId: string): boolean {
    return this.#count("original_id = ?", originalId) > 0;
  }

  /** Strangers get one invitation to link, not one per post. */
  wasInvited(authorId: string): boolean {
    return this.#count("author_id = ? AND invited = 1", authorId) > 0;
  }

  readToday(): number {
    return this.used("read");
  }
  used(kind: "read" | "reply" | "identity") {
    return Number(
      this.#db
        .prepare("SELECT COALESCE(sum(units),0) AS n FROM x_usage WHERE kind=? AND at>?")
        .get(kind, this.#now() - DAY)?.n,
    );
  }
  // Keep the full reservation on uncertain responses or process death.
  reserve(kind: "read" | "reply" | "identity", units: number, limit: number) {
    const now = this.#now();
    this.#db.prepare("DELETE FROM x_usage WHERE at<=?").run(now - DAY);
    const { changes, lastInsertRowid } = this.#db
      .prepare(
        `INSERT INTO x_usage(kind,units,at)
 SELECT ?,?,? WHERE ?+(SELECT COALESCE(sum(units),0) FROM x_usage WHERE kind=? AND at>?)<=?`,
      )
      .run(kind, units, now, units, kind, now - DAY, limit);
    if (!changes) throw new Error("Daily X quota exhausted");
    return (actual: number) => {
      if (actual > units || actual < 0) throw new Error("Unexpected page size");
      this.#db.prepare("UPDATE x_usage SET units=? WHERE id=?").run(actual, lastInsertRowid);
    };
  }
  advance(post: Post) {
    this.#db.prepare("INSERT OR REPLACE INTO x_cursor VALUES (1,?,?)").run(post.id, post.postedAt);
  }
  hasReady() {
    return !!this.#db.prepare("SELECT 1 FROM mentions WHERE reply_state='ready' LIMIT 1").get();
  }

  add(post: Post, next: NextReply, invited = false): void {
    const state = next === null ? "none" : "text" in next ? "ready" : "waiting";
    this.#db
      .prepare(
        `INSERT INTO mentions (original_id, post_id, author_id, posted_at, order_id, reply,
           reply_state, invited, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        post.originalId,
        post.id,
        post.authorId,
        post.postedAt,
        next && "orderId" in next ? next.orderId : null,
        next && "text" in next ? next.text : null,
        state,
        invited ? 1 : 0,
        this.#now(),
      );
  }

  /** Mentions whose order has to finish before they can be answered. */
  waiting(): { originalId: string; orderId: number }[] {
    return this.#db
      .prepare("SELECT original_id, order_id FROM mentions WHERE reply_state = 'waiting'")
      .all()
      .map((row) => waitingSchema.parse(row))
      .map((row) => ({ originalId: row.original_id, orderId: row.order_id }));
  }

  ready(originalId: string, text: string): void {
    this.#db
      .prepare(
        "UPDATE mentions SET reply = ?, reply_state = 'ready' WHERE original_id = ? AND reply_state = 'waiting'",
      )
      .run(text, originalId);
  }

  /** Takes the next reply to send. */
  takeReply(): { originalId: string; postId: string; text: string } | undefined {
    const row = this.#db
      .prepare(
        `UPDATE mentions SET reply_state = 'sending' WHERE original_id = (
           SELECT original_id FROM mentions WHERE reply_state = 'ready' ORDER BY created_at LIMIT 1
         ) RETURNING original_id, post_id, reply`,
      )
      .get();
    if (!row) return undefined;
    const { original_id: originalId, post_id: postId, reply: text } = readySchema.parse(row);
    return { originalId, postId, text };
  }

  sent(originalId: string, replyId: string): void {
    this.#db
      .prepare("UPDATE mentions SET reply_state = 'sent', reply_id = ? WHERE original_id = ?")
      .run(replyId, originalId);
  }

  /** `ready` tries again later. The other two are final. */
  notSent(originalId: string, state: "ready" | "failed" | "unknown"): void {
    this.#db
      .prepare("UPDATE mentions SET reply_state = ? WHERE original_id = ?")
      .run(state, originalId);
  }

  /** Run at startup: nobody knows whether these replies left. */
  closeInterrupted(): void {
    this.#db.exec("UPDATE mentions SET reply_state = 'unknown' WHERE reply_state = 'sending'");
  }

  #count(where: string, value: string | number): number {
    const row = this.#db.prepare(`SELECT count(*) AS n FROM mentions WHERE ${where}`).get(value);
    return Number(row?.n);
  }
}
