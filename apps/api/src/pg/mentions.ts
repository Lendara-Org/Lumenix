import type { Sql } from "postgres";
import type { BotBackend } from "../persistence.ts";
import type { Post } from "../bot/client.ts";
import type { NextReply } from "../bot/store.ts";

type Kind = "identity" | "reply" | "read";
export class PgMentions implements BotBackend {
  private readonly sql: Sql;
  private readonly now: () => number;
  constructor(sql: Sql, now: () => number) {
    this.sql = sql;
    this.now = now;
  }
  async latest() {
    const [r] = await this.sql<
      { id: string; postedAt: number }[]
    >`SELECT post_id AS id,posted_at::float8 AS "postedAt" FROM (SELECT post_id,posted_at FROM peep.cursor UNION ALL SELECT post_id,posted_at FROM peep.mentions) ids ORDER BY length(post_id) DESC,post_id DESC LIMIT 1`;
    return r;
  }
  async has(id: string) {
    return (await this.sql`SELECT 1 FROM peep.mentions WHERE original_id=${id}`).length > 0;
  }
  async wasInvited(id: string) {
    return (
      (await this.sql`SELECT 1 FROM peep.mentions WHERE author_id=${id} AND invited LIMIT 1`)
        .length > 0
    );
  }
  readToday() {
    return this.used("read");
  }
  async used(kind: Kind) {
    const [r] = await this
      .sql`SELECT COALESCE(sum(units),0) AS n FROM peep.usage WHERE kind=${kind} AND at>${this.now() - 86400}`;
    return Number(r?.n);
  }
  async reserve(kind: Kind, units: number, limit: number) {
    const id = await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(8214103)`;
      await tx`DELETE FROM peep.usage WHERE at<=${this.now() - 86400}`;
      const [r] = await tx<
        { id: number }[]
      >`INSERT INTO peep.usage(kind,units,at) SELECT ${kind},${units},${this.now()} WHERE ${units}::int+(SELECT coalesce(sum(units),0) FROM peep.usage WHERE kind=${kind})<=${limit} RETURNING id`;
      if (!r) throw new Error("Daily X quota exhausted");
      return r.id;
    });
    return async (actual: number) => {
      if (actual < 0 || actual > units) throw new Error("Invalid usage");
      await this.sql`UPDATE peep.usage SET units=${actual} WHERE id=${id}`;
    };
  }
  async advance(post: Post) {
    await this
      .sql`INSERT INTO peep.cursor VALUES(true,${post.id},${post.postedAt}) ON CONFLICT(singleton) DO UPDATE SET post_id=excluded.post_id,posted_at=excluded.posted_at`;
  }
  async hasReady() {
    return (
      (await this.sql`SELECT 1 FROM peep.mentions WHERE reply_state='ready' LIMIT 1`).length > 0
    );
  }
  async add(p: Post, next: NextReply, invited = false) {
    const state = next === null ? "none" : "text" in next ? "ready" : "waiting";
    await this
      .sql`INSERT INTO peep.mentions(original_id,post_id,author_id,posted_at,order_id,reply,reply_state,invited)
 VALUES(${p.originalId},${p.id},${p.authorId},${p.postedAt},${next && "orderId" in next ? next.orderId : null},${next && "text" in next ? next.text : null},${state},${invited}) ON CONFLICT DO NOTHING`;
  }
  async waiting() {
    return await this.sql<
      { originalId: string; orderId: number }[]
    >`SELECT original_id AS "originalId",order_id AS "orderId" FROM peep.mentions WHERE reply_state='waiting'`;
  }
  async ready(id: string, text: string) {
    await this
      .sql`UPDATE peep.mentions SET reply=${text},reply_state='ready' WHERE original_id=${id} AND reply_state='waiting'`;
  }
  async takeReply() {
    const [row] = await this.sql<
      { originalId: string; postId: string; text: string }[]
    >`UPDATE peep.mentions m SET reply_state='sending' WHERE original_id=(SELECT original_id FROM peep.mentions WHERE reply_state='ready' ORDER BY posted_at LIMIT 1 FOR UPDATE SKIP LOCKED) AND (m.order_id IS NULL OR EXISTS(SELECT 1 FROM peep.orders o JOIN peep.accounts a ON a.id=o.user_id WHERE o.id=m.order_id AND o.link_version=a.link_version AND o.author_id=a.x_user_id AND a.generation=o.generation)) RETURNING original_id AS "originalId",post_id AS "postId",reply AS text`;
    return row;
  }
  async sent(id: string, reply: string) {
    await this
      .sql`UPDATE peep.mentions SET reply_state='sent',reply_id=${reply} WHERE original_id=${id} AND reply_state='sending'`;
  }
  async notSent(id: string, state: "ready" | "failed" | "unknown") {
    await this
      .sql`UPDATE peep.mentions SET reply_state=${state} WHERE original_id=${id} AND reply_state='sending'`;
  }
  async closeInterrupted() {
    await this.sql`UPDATE peep.mentions SET reply_state='unknown' WHERE reply_state='sending'`;
  }
}
