import type { Sql, ISql, Fragment } from "postgres";
import type { OrderQueue } from "../persistence.ts";
import { PgPayees } from "./payees.ts";
import {
  orderSchema,
  accountSchema,
  type Order,
  type NewOrder,
  type Submission,
} from "../orders/store.ts";
import type { VaultAsset } from "@peep/stellar";
import type { OrderError } from "../orders/errors.ts";

// PostgreSQL int8 values are strings. Only counters and bounded ledger timestamps are numbers.
export class PgOrders implements OrderQueue {
  private readonly sql: Sql;
  private readonly now: () => number;
  private readonly payees: PgPayees;
  constructor(sql: Sql, now: () => number) {
    this.sql = sql;
    this.now = now;
    this.payees = new PgPayees(sql);
  }
  async findAccount(id: string, asset: VaultAsset = "XLM") {
    // These tables keep one vault per wallet, so here only XLM vaults can be linked.
    if (asset !== "XLM") return undefined;
    const [row] = await this
      .sql`SELECT id AS user_id,vault AS contract_id,linked_at::float8 AS linked_at FROM peep.accounts WHERE x_user_id=${id} AND generation IS NOT NULL`;
    return row && accountSchema.parse(row);
  }
  findPayee(id: number, handle: string) {
    return this.payees.find(id, handle);
  }
  async create(o: NewOrder) {
    if (o.source !== "x") throw new Error("Only verified X posts");
    await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(8214102)`;
      await tx`INSERT INTO peep.orders(source,source_id,user_id,vault,owner,author_id,link_version,generation,amount_in,posted_at,updated_at,status${o.payee ? tx`,payee,payee_handle` : tx``})
 SELECT 'x',${o.sourceId},id,vault,wallet,x_user_id,link_version,generation,${o.amountIn.toString()},${o.postedAt},${this.now()},'pending'${o.payee ? tx`,${o.payee.address},${o.payee.handle}` : tx``}
 FROM peep.accounts WHERE id=${o.userId} AND vault=${o.vault} AND x_user_id=${o.authorId} AND linked_at<${o.postedAt} AND generation IS NOT NULL ON CONFLICT(source_id) DO NOTHING`;
    });
    const order = await this.one(this.sql`source_id=${o.sourceId}`);
    if (order?.authorId !== o.authorId || order.userId !== o.userId || order.vault !== o.vault)
      throw new Error("Invalid order identity");
    return order;
  }
  private async one(where: Fragment) {
    const [row] = await this.sql`SELECT * FROM peep.orders WHERE ${where} LIMIT 1`;
    if (!row) return undefined;
    for (const key of ["generation", "posted_at", "tx_expires_at", "submitted_at", "ledger"]) {
      if (row[key] !== null) row[key] = Number(row[key]);
    }
    return orderSchema.parse(row);
  }
  latestOf(id: number) {
    return this.one(
      this
        .sql`user_id=${id} AND EXISTS (SELECT 1 FROM peep.accounts a WHERE a.id=orders.user_id AND a.link_version=orders.link_version AND a.x_user_id=orders.author_id AND a.generation=orders.generation AND a.vault=orders.vault) ORDER BY id DESC`,
    );
  }
  get(id: number) {
    return this.one(this.sql`id=${id}`);
  }
  inFlight() {
    return this.one(this.sql`status='submitting'`);
  }
  nextPending() {
    return this.one(this.sql`status='pending' ORDER BY id`);
  }
  async unknown() {
    const order = await this.one(this.sql`status='unknown' ORDER BY updated_at,id`);
    if (order)
      await this
        .sql`UPDATE peep.orders SET updated_at=${this.now()} WHERE id=${order.id} AND status='unknown'`;
    return order;
  }
  async authorized(o: Order, authors?: readonly string[], sql: ISql = this.sql) {
    const [row] = await sql<
      { x_handle: string }[]
    >`SELECT x_handle FROM peep.accounts WHERE id=${o.userId} AND wallet=${o.owner} AND x_user_id=${o.authorId} AND vault=${o.vault} AND link_version=${o.linkVersion} AND generation=${o.generation}`;
    return !!row && !!authors?.some((a) => a.toLowerCase() === row.x_handle.toLowerCase());
  }
  async startSubmission(o: Order, s: Submission, authors?: readonly string[]) {
    return await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(8214102)`;
      const [pending] =
        await tx`SELECT id FROM peep.orders WHERE id=${o.id} AND status='pending' AND NOT EXISTS(SELECT 1 FROM peep.orders WHERE status='submitting') FOR UPDATE`;
      if (
        !pending ||
        s.generation !== o.generation ||
        !(await this.authorized(o, authors, tx)) ||
        s.expiresAt <= this.now()
      )
        return null;
      const signed = s.sign();
      const update =
        await tx`UPDATE peep.orders SET status='submitting',quoted_out=${s.quotedOut.toString()},min_out=${s.minOut.toString()},nonce=${s.nonce.toString()},tx_hash=${signed.hash},tx_xdr=${signed.xdr},tx_expires_at=${s.expiresAt},submitted_at=${this.now()},updated_at=${this.now()} WHERE id=${o.id} AND status='pending'`;
      if (update.count !== 1) throw new Error("Order reservation failed");
      return signed;
    });
  }
  async confirm(id: number, r: { amountOut: bigint; fee: bigint; ledger: number }) {
    await this
      .sql`UPDATE peep.orders SET status='confirmed',error=NULL,amount_out=${r.amountOut.toString()},fee=${r.fee.toString()},ledger=${r.ledger},updated_at=${this.now()} WHERE id=${id} AND status IN ('submitting','unknown')`;
  }
  async reject(id: number, error: OrderError) {
    await this
      .sql`UPDATE peep.orders SET status='rejected',error=${error},updated_at=${this.now()} WHERE id=${id} AND status='pending'`;
  }
  async fail(id: number, error: OrderError) {
    await this
      .sql`UPDATE peep.orders SET status='failed',error=${error},updated_at=${this.now()} WHERE id=${id} AND status IN ('submitting','unknown')`;
  }
  async markUnknown(id: number) {
    await this
      .sql`UPDATE peep.orders SET status='unknown',error='UNVERIFIED',updated_at=${this.now()} WHERE id=${id} AND status='submitting'`;
  }
}
