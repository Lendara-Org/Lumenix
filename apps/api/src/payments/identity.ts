import type { DatabaseSync } from "node:sqlite";
import { Keypair } from "@stellar/stellar-sdk";
import { paymentConsent } from "@peep/shared";
import { z } from "zod";
import { hash, newSecret } from "../auth/store.ts";
import { XIdentity, type XUser, type XAppCredentials } from "../auth/x.ts";

export interface PaymentDirectory {
  lookup(handle: string): Promise<XUser>;
  oauth: Pick<XIdentity, "authorizeUrl" | "identify"> | null;
}

export function xDirectory(
  credentials: XAppCredentials,
  bearer: string,
  site: string,
  transport: typeof fetch = fetch,
): PaymentDirectory {
  return {
    oauth: new XIdentity(credentials, site + "/api/payments/callback", transport),
    async lookup(handle) {
      const response = await transport(
        "https://api.x.com/2/users/by/username/" + encodeURIComponent(handle),
        {
          headers: { Authorization: "Bearer " + bearer },
          signal: AbortSignal.timeout(8000),
          redirect: "error",
        },
      );
      if (!response.ok) throw new Error("UNAVAILABLE");
      const { data } = z
        .object({
          data: z.object({
            id: z.string().regex(/^\d{1,20}$/),
            username: z.string().regex(/^\w{1,15}$/),
          }),
        })
        .parse(await response.json());
      return { id: data.id, handle: data.username };
    },
  };
}

const ticket = z.object({
  xId: z.string(),
  handle: z.string(),
  nonce: z.string(),
  expires: z.int(),
});

/** Isolated from the vault's X logins. Tokens never reach disk. */
export class ReceivingIdentity {
  readonly #db: DatabaseSync;
  readonly #now: () => number;
  readonly #site: string;
  readonly #users: ReadonlyMap<string, string>;
  readonly #directory: PaymentDirectory;

  constructor(
    db: DatabaseSync,
    now: () => number,
    site: string,
    users: ReadonlyMap<string, string>,
    directory: PaymentDirectory,
  ) {
    this.#db = db;
    this.#now = now;
    this.#site = site;
    this.#users = users;
    this.#directory = directory;
    db.exec(`
    CREATE TABLE IF NOT EXISTS payments_login (
     wallet TEXT PRIMARY KEY, session TEXT NOT NULL, state TEXT, verifier TEXT, expires INTEGER NOT NULL,
     xId TEXT, handle TEXT, nonce TEXT, claimed INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS payments_usage (at INTEGER NOT NULL) STRICT;
   `);
  }
  #reserve() {
    const now = this.#now();
    this.#db.prepare("DELETE FROM payments_usage WHERE at<=?").run(now - 86400);
    // All processes share one cap. A failed call still consumes a reservation.
    if (
      !this.#db
        .prepare(
          "INSERT INTO payments_usage(at) SELECT ? WHERE (SELECT count(*) FROM payments_usage)<96",
        )
        .run(now).changes
    )
      throw new Error("BUSY");
  }
  #validate(user: XUser) {
    const handle = user.handle.toLowerCase();
    if (!this.#users.has(handle)) throw new Error("NOT_ALLOWED");
    if (this.#users.get(handle) !== user.id) throw new Error("IDENTITY_CHANGED");
    return { handle, xId: user.id };
  }
  async resolve(handle: string) {
    if (!this.#users.has(handle)) throw new Error("NOT_ALLOWED");
    this.#reserve();
    const user = await this.#directory.lookup(handle);
    if (handle !== user.handle.toLowerCase()) throw new Error("IDENTITY_CHANGED");
    return this.#validate(user);
  }
  start(wallet: string, token: string, demoUser?: XUser) {
    const session = hash(token);
    const existing = this.#db
      .prepare(
        "SELECT * FROM payments_login WHERE wallet=? AND session=? AND expires>? AND nonce IS NOT NULL",
      )
      .get(wallet, session, this.#now());
    if (existing) return ticket.parse(existing);
    const oauth = this.#directory.oauth;
    if (!oauth && !demoUser) throw new Error("FORBIDDEN");
    const state = newSecret(),
      verifier = newSecret();
    this.#db.prepare("DELETE FROM payments_login WHERE expires<=?").run(this.#now());
    this.#db
      .prepare(
        "INSERT OR REPLACE INTO payments_login(wallet,session,state,verifier,expires) VALUES(?,?,?,?,?)",
      )
      .run(wallet, session, hash(state), verifier, this.#now() + 300);
    if (oauth) return { url: oauth.authorizeUrl(state, verifier) };
    if (!demoUser) throw new Error("FORBIDDEN");
    return this.#issue(wallet, token, state, demoUser);
  }
  async callback(wallet: string, token: string, state: string, code: string) {
    const oauth = this.#directory.oauth;
    const row = this.#db
      .prepare(
        "UPDATE payments_login SET claimed=1 WHERE wallet=? AND session=? AND state=? AND expires>? AND claimed=0 RETURNING verifier",
      )
      .get(wallet, hash(token), hash(state), this.#now());
    if (!oauth || typeof row?.verifier !== "string") throw new Error("STALE");
    this.#reserve();
    this.#issue(wallet, token, state, await oauth.identify(code, row.verifier));
  }
  #issue(wallet: string, token: string, state: string, user: XUser) {
    const { xId, handle } = this.#validate(user);
    const proof = this.#db
      .prepare(
        `UPDATE payments_login SET xId=?,handle=?,nonce=?,state=NULL,verifier=NULL,claimed=1
      WHERE wallet=? AND session=? AND state=? AND expires>? RETURNING *`,
      )
      .get(xId, handle, newSecret(), wallet, hash(token), hash(state), this.#now());
    if (!proof) throw new Error("STALE");
    return ticket.parse(proof);
  }
  consume(wallet: string, token: string, nonce: string, signature: string) {
    const row = this.#db
      .prepare(
        "DELETE FROM payments_login WHERE wallet=? AND session=? AND nonce=? AND expires>? RETURNING *",
      )
      .get(wallet, hash(token), nonce, this.#now());
    if (!row) throw new Error("STALE");
    const { xId, handle, expires } = ticket.parse(row);
    this.#validate({ id: xId, handle });
    const msg = paymentConsent(this.#site, wallet, xId, handle, nonce, expires);
    if (!Keypair.fromPublicKey(wallet).verifyMessage(msg, Buffer.from(signature, "base64")))
      throw new Error("SIGNATURE");
    return xId;
  }
  deny(wallet: string, token: string, state: string) {
    this.#db
      .prepare("DELETE FROM payments_login WHERE wallet=? AND session=? AND state=?")
      .run(wallet, hash(token), hash(state));
  }
  clear(wallet: string) {
    this.#db.prepare("DELETE FROM payments_login WHERE wallet=?").run(wallet);
  }
}
