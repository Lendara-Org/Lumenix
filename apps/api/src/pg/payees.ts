import type { Sql } from "postgres";
import { payeeSchema, type Payee } from "../orders/store.ts";

/** Room for old names too, because a vault only holds 20 people at a time. */
const MAX_NAMES = 100;

/** The names each owner gave to the addresses the vault may pay. They give no permission. */
export class PgPayees {
  private readonly sql: Sql;
  private found = false;
  constructor(sql: Sql) {
    this.sql = sql;
  }
  /** False until the second migration runs, so this code can be deployed before it. */
  async ready(): Promise<boolean> {
    if (this.found) return true;
    const [row] = await this
      .sql`SELECT coalesce(has_table_privilege(to_regclass('peep.payees'),'INSERT'),false) AS ready`;
    this.found = row?.ready === true;
    return this.found;
  }
  async save(wallet: string, { handle, address }: Payee): Promise<void> {
    const name = handle.toLowerCase();
    const saved = await this.sql`INSERT INTO peep.payees(wallet,handle,address)
 SELECT ${wallet},${name},${address} WHERE (SELECT count(*) FROM peep.payees WHERE wallet=${wallet} AND handle<>${name})<${MAX_NAMES}
 ON CONFLICT(wallet,handle) DO UPDATE SET address=excluded.address`;
    if (saved.count !== 1) throw new Error("Too many names");
  }
  async list(wallet: string): Promise<Payee[]> {
    const rows = await this
      .sql`SELECT handle,address FROM peep.payees WHERE wallet=${wallet} ORDER BY handle`;
    return rows.map((row) => payeeSchema.parse(row));
  }
  async find(accountId: number, handle: string): Promise<Payee | undefined> {
    if (!(await this.ready())) return undefined;
    const [row] = await this.sql`SELECT p.handle,p.address FROM peep.payees p
 JOIN peep.accounts a USING(wallet) WHERE a.id=${accountId} AND p.handle=${handle.toLowerCase()}`;
    return row && payeeSchema.parse(row);
  }
}
