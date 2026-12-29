import type { Sql } from "postgres";

/** Each one runs once, in order. Never change one that already ran: add another. */
const MIGRATIONS = [
  `
 CREATE TABLE peep.challenges(nonce_hash text primary key,wallet text not null,message text not null, expires_at bigint not null);
 CREATE TABLE peep.sessions(token_hash text primary key,wallet text not null,expires_at bigint not null);
 CREATE INDEX sessions_owner ON peep.sessions(wallet);
 CREATE TABLE peep.x_logins(session_hash text primary key references peep.sessions on delete cascade, wallet text unique not null, state_hash text not null, verifier text not null, expires_at bigint not null,vault text not null,generation bigint not null,claimed boolean not null default false);
 CREATE TABLE peep.accounts(id integer generated always as identity primary key,wallet text unique not null,x_user_id text unique,x_handle text,vault text unique not null,linked_at bigint not null,link_version int not null default 1,generation bigint);
 CREATE TABLE peep.orders(id integer generated always as identity primary key,source text not null check(source='x'),source_id text not null unique,user_id int references peep.accounts not null,
 vault text not null,owner text not null,author_id text not null,link_version int not null,generation bigint not null,nonce text,
 amount_in text not null check(amount_in ~ '^[1-9][0-9]*$'),posted_at bigint not null,updated_at bigint not null,
 status text not null check(status in ('pending','submitting','unknown','confirmed','failed','rejected')),
 quoted_out text,min_out text,tx_hash text unique,tx_xdr text,tx_expires_at bigint,submitted_at bigint,amount_out text,fee text,ledger bigint,error text,
 check(status!='confirmed' or (amount_out is not null and tx_hash is not null and amount_out::numeric>=min_out::numeric)));
 CREATE UNIQUE INDEX one_in_flight ON peep.orders(status) WHERE status='submitting';
 CREATE INDEX order_history ON peep.orders(owner,vault,id desc);
 CREATE TABLE peep.mentions(original_id text primary key,post_id text not null,author_id text not null,posted_at bigint not null,order_id int references peep.orders,reply text,reply_id text,reply_state text not null,invited boolean not null);
 CREATE TABLE peep.cursor(singleton boolean primary key check(singleton),post_id text not null,posted_at bigint not null);
 CREATE TABLE peep.usage(id integer generated always as identity primary key, kind text not null,units int not null check(units>=0),at bigint not null);
 CREATE INDEX usage_window ON peep.usage(kind,at);
 CREATE TABLE peep.tokens(singleton boolean primary key check(singleton),seed_hash text not null,access_token text not null,refresh_token text not null,expires_at bigint not null);
 CREATE TABLE peep.jobs(name text primary key,lease text not null,until_time bigint not null);
 CREATE TABLE peep.rate_limit(bucket bigint primary key, requests int not null);
 `,
  // Payments to people the owner approved in the vault.
  `
 CREATE TABLE peep.payees(wallet text not null,handle text not null check(handle=lower(handle)),address text not null,primary key(wallet,handle));
 ALTER TABLE peep.orders ADD COLUMN payee text, ADD COLUMN payee_handle text, ADD CONSTRAINT named_payee check((payee is null)=(payee_handle is null));
 `,
];

/** Null before the first migration. */
export async function schemaVersion(sql: Sql): Promise<number | null> {
  const [table] = await sql`SELECT to_regclass('peep.migrations') IS NOT NULL AS exists`;
  if (table?.exists !== true) return null;
  const [row] = await sql<
    { version: number | null }[]
  >`SELECT max(version) AS version FROM peep.migrations`;
  return row?.version ?? null;
}

// Never expose these financial and session tables through the public Data API.
export async function migrate(sql: Sql, target = MIGRATIONS.length) {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(8214101)`;
    await tx`CREATE SCHEMA IF NOT EXISTS peep`;
    await tx`REVOKE ALL ON SCHEMA peep FROM PUBLIC`;
    await tx`CREATE TABLE IF NOT EXISTS peep.migrations(version integer PRIMARY KEY)`;
    const [current] = await tx<
      { version: number }[]
    >`SELECT coalesce(max(version),0) AS version FROM peep.migrations`;
    const applied = current?.version ?? 0;
    if (applied > MIGRATIONS.length) throw new Error("Unknown PostgreSQL schema");
    for (const [index, migration] of MIGRATIONS.slice(0, target).entries()) {
      if (index < applied) continue;
      await tx.unsafe(migration);
      await tx`INSERT INTO peep.migrations VALUES (${index + 1})`;
    }
  });
}
