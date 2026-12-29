import { chmodSync, existsSync, mkdirSync, openSync, closeSync, lstatSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Each entry runs once, in order. Never edit one that was released. */
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    wallet TEXT NOT NULL UNIQUE,
    x_user_id TEXT UNIQUE,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE vaults (
    user_id INTEGER PRIMARY KEY REFERENCES users (id),
    contract_id TEXT NOT NULL UNIQUE,
    linked_at INTEGER NOT NULL
  ) STRICT;

  -- Amounts are base units stored as text, because they can exceed 64 bits.
  CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL CHECK (source IN ('x', 'demo')),
    source_id TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users (id),
    vault TEXT NOT NULL,
    amount_in TEXT NOT NULL,
    posted_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
      status IN ('pending', 'submitting', 'confirmed', 'failed', 'rejected', 'unknown')
    ),
    quoted_out TEXT,
    min_out TEXT,
    generation INTEGER,
    nonce TEXT,
    tx_hash TEXT UNIQUE,
    tx_xdr TEXT,
    tx_expires_at INTEGER,
    submitted_at INTEGER,
    amount_out TEXT,
    fee TEXT,
    ledger INTEGER,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (source, source_id)
  ) STRICT;

  CREATE INDEX orders_by_user ON orders (user_id, id);
  CREATE INDEX orders_by_status ON orders (status, id);

  -- The operator has one account, so only one transaction may be in flight,
  -- even with two workers running.
  CREATE UNIQUE INDEX one_order_in_flight ON orders (status) WHERE status = 'submitting';
  `,
  `
  ALTER TABLE users ADD COLUMN x_handle TEXT;

  CREATE TABLE challenges (
    nonce_hash TEXT PRIMARY KEY,
    wallet TEXT NOT NULL,
    message TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    wallet TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE x_logins (
    session_hash TEXT PRIMARY KEY REFERENCES sessions (token_hash) ON DELETE CASCADE,
    state_hash TEXT NOT NULL,
    verifier TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;
  `,
  `
  CREATE TABLE x_bot_token (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    seed_hash TEXT NOT NULL,
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;

  -- One row per post, also when it was edited. The text is not kept.
  CREATE TABLE mentions (
    original_id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    posted_at INTEGER NOT NULL,
    order_id INTEGER REFERENCES orders (id),
    reply TEXT,
    reply_state TEXT NOT NULL CHECK (
      reply_state IN ('none', 'waiting', 'ready', 'sending', 'sent', 'failed', 'unknown')
    ),
    reply_id TEXT,
    invited INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE INDEX mentions_by_state ON mentions (reply_state, created_at);
  CREATE INDEX mentions_by_author ON mentions (author_id);
  `,
  `
 ALTER TABLE x_logins ADD COLUMN vault TEXT;
 ALTER TABLE vaults ADD COLUMN link_version INTEGER NOT NULL DEFAULT 0;
 ALTER TABLE vaults ADD COLUMN policy_generation INTEGER;
 ALTER TABLE orders ADD COLUMN link_version INTEGER;
 ALTER TABLE orders ADD COLUMN author_id TEXT;
 ALTER TABLE orders ADD COLUMN owner TEXT;
 UPDATE orders SET status='rejected', error='NO_PERMISSION' WHERE status='pending';
 CREATE TRIGGER cancel_pending AFTER UPDATE OF link_version ON vaults
 BEGIN
   UPDATE orders SET status='rejected', error='NO_PERMISSION', updated_at=NEW.linked_at
   WHERE user_id=NEW.user_id AND status='pending';
 END;
 `,
  `CREATE TABLE x_usage (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, units INTEGER NOT NULL, at INTEGER NOT NULL) STRICT;
 CREATE INDEX usage_window ON x_usage(kind,at);
 INSERT INTO x_usage(kind,units,at) SELECT 'read',1,created_at FROM mentions;
 CREATE TABLE x_cursor (id INTEGER PRIMARY KEY CHECK(id=1), post_id TEXT NOT NULL, posted_at INTEGER NOT NULL) STRICT;
 `,
  `UPDATE orders SET owner=(SELECT wallet FROM users WHERE users.id=orders.user_id)
 WHERE owner IS NULL AND status IN ('unknown','submitting');`,
  `CREATE TRIGGER stop_replies_on_unlink AFTER UPDATE OF x_user_id ON users
   WHEN OLD.x_user_id IS NOT NEW.x_user_id
   BEGIN
     UPDATE mentions SET reply_state='none' WHERE author_id=OLD.x_user_id
       AND reply_state IN ('ready','waiting');
   END;
   CREATE TRIGGER stop_replies_on_policy_change AFTER UPDATE OF link_version ON vaults
   BEGIN
     UPDATE mentions SET reply_state='none'
       WHERE author_id=(SELECT x_user_id FROM users WHERE id=OLD.user_id)
       AND reply_state IN ('ready','waiting');
   END;
   UPDATE mentions SET reply_state='none' WHERE reply_state IN ('ready','waiting')
     AND author_id IN (SELECT x_user_id FROM users JOIN vaults ON users.id=vaults.user_id WHERE policy_generation IS NULL);
  `,
  `ALTER TABLE x_logins ADD COLUMN wallet TEXT;
   ALTER TABLE x_logins ADD COLUMN generation INTEGER;
   ALTER TABLE x_logins ADD COLUMN claimed INTEGER NOT NULL DEFAULT 0;
   CREATE UNIQUE INDEX one_login_per_wallet ON x_logins(wallet);`,
  `CREATE TABLE x_trials (deadline INTEGER PRIMARY KEY, started_at INTEGER NOT NULL) STRICT;`,
  `-- Who each owner may pay by name. The vault enforces the address and the allowance.
  CREATE TABLE payees (
    user_id INTEGER NOT NULL REFERENCES users (id),
    handle TEXT NOT NULL,
    address TEXT NOT NULL,
    PRIMARY KEY (user_id, handle)
  ) STRICT;
  ALTER TABLE orders ADD COLUMN payee TEXT;
  ALTER TABLE orders ADD COLUMN payee_handle TEXT;`,
  `-- One vault for each token. SQLite cannot change a primary key, so the table is made again.
  CREATE TABLE vaults_by_asset (
    user_id INTEGER NOT NULL REFERENCES users (id),
    asset TEXT NOT NULL CHECK (asset IN ('XLM', 'USDC')),
    contract_id TEXT NOT NULL UNIQUE,
    linked_at INTEGER NOT NULL,
    link_version INTEGER NOT NULL DEFAULT 0,
    policy_generation INTEGER,
    PRIMARY KEY (user_id, asset)
  ) STRICT;
  INSERT INTO vaults_by_asset
    SELECT user_id, 'XLM', contract_id, linked_at, link_version, policy_generation FROM vaults;
  DROP TABLE vaults;
  ALTER TABLE vaults_by_asset RENAME TO vaults;
  ALTER TABLE orders ADD COLUMN asset TEXT NOT NULL DEFAULT 'XLM' CHECK (asset IN ('XLM', 'USDC'));

  -- Dropping the table dropped its triggers. Linking one vault leaves the orders of the other.
  CREATE TRIGGER cancel_pending AFTER UPDATE OF link_version ON vaults
  BEGIN
    UPDATE orders SET status='rejected', error='NO_PERMISSION', updated_at=NEW.linked_at
    WHERE user_id=NEW.user_id AND vault=OLD.contract_id AND status='pending';
  END;
  CREATE TRIGGER stop_replies_on_policy_change AFTER UPDATE OF link_version ON vaults
  BEGIN
    UPDATE mentions SET reply_state='none'
      WHERE author_id=(SELECT x_user_id FROM users WHERE id=OLD.user_id)
      AND reply_state IN ('ready','waiting');
  END;`,
];

export function openDatabase(path: string): DatabaseSync {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (!existsSync(path)) closeSync(openSync(path, "wx", 0o600));
    if (!lstatSync(path).isFile()) throw new Error("Expected a regular database file");
    chmodSync(path, 0o600);
  }
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    migrate(db);
    // It holds the session of the bot on X, so only this user may read it.
    for (const file of [path, `${path}-wal`, `${path}-shm`]) {
      if (existsSync(file)) chmodSync(file, 0o600);
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function migrate(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    const applied = Number(db.prepare("PRAGMA user_version").get()?.user_version);
    if (applied > MIGRATIONS.length) throw new Error("Database schema is newer than this API");
    for (const migration of MIGRATIONS.slice(applied)) db.exec(migration);
    db.exec(`PRAGMA user_version = ${String(MIGRATIONS.length)}`);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
