import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

const CHALLENGE_SECONDS = 5 * 60;
const X_LOGIN_SECONDS = 10 * 60;
export const SESSION_SECONDS = 7 * 86_400;

const challengeSchema = z.object({ wallet: z.string(), message: z.string() });
const loginSchema = z.object({ verifier: z.string(), vault: z.string() });
const sessionSchema = z
  .object({
    wallet: z.string(),
    x_handle: z.string().nullable(),
    contract_id: z.string().nullable(),
    policy_generation: z.number().nullable(),
  })
  .transform((row) => ({
    wallet: row.wallet,
    xHandle: row.x_handle,
    ...(row.x_handle && { vault: row.contract_id, generation: row.policy_generation }),
  }));

export type Challenge = z.infer<typeof challengeSchema>;
export type Session = z.infer<typeof sessionSchema>;

/** Secrets are stored hashed, so a copy of the database opens no session. */
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
export const newSecret = () => randomBytes(32).toString("base64url");

/** Short-lived proofs. Each challenge and each X login works once. */
export class AuthStore {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  /** `now` returns Unix seconds. */
  constructor(db: DatabaseSync, now: () => number) {
    this.#db = db;
    this.#now = now;
  }

  createChallenge(wallet: string, site: string): { nonce: string; message: string } {
    const nonce = newSecret();
    const expiresAt = this.#now() + CHALLENGE_SECONDS;
    const message = [
      "Peep: prove that this wallet is yours.",
      "This signature moves no funds.",
      "",
      `Site: ${site}`,
      "Network: Stellar testnet",
      `Wallet: ${wallet}`,
      `Code: ${nonce}`,
      `Expires: ${new Date(expiresAt * 1000).toISOString()}`,
    ].join("\n");
    this.#db.prepare("DELETE FROM challenges WHERE expires_at <= ?").run(this.#now());
    this.#db
      .prepare(
        "INSERT INTO challenges (nonce_hash, wallet, message, expires_at) VALUES (?, ?, ?, ?)",
      )
      .run(hash(nonce), wallet, message, expiresAt);
    return { nonce, message };
  }

  takeChallenge(nonce: string): Challenge | undefined {
    const row = this.#db
      .prepare(
        "DELETE FROM challenges WHERE nonce_hash = ? AND expires_at > ? RETURNING wallet, message",
      )
      .get(hash(nonce), this.#now());
    return row && challengeSchema.parse(row);
  }

  /** Returns the token for the cookie. */
  createSession(wallet: string): string {
    const token = newSecret();
    this.#db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(this.#now());
    this.#db
      .prepare("INSERT INTO sessions (token_hash, wallet, expires_at) VALUES (?, ?, ?)")
      .run(hash(token), wallet, this.#now() + SESSION_SECONDS);
    return token;
  }

  findSession(token: string, fresh = false): Session | undefined {
    const row = this.#db
      .prepare(
        `SELECT sessions.wallet,x_handle,contract_id,policy_generation FROM sessions
         LEFT JOIN users ON users.wallet = sessions.wallet LEFT JOIN vaults ON vaults.user_id=users.id
         WHERE token_hash = ? AND expires_at > ?`,
      )
      .get(hash(token), this.#now() + (fresh ? SESSION_SECONDS - CHALLENGE_SECONDS : 0));
    return row && sessionSchema.parse(row);
  }

  logout(token: string) {
    this.#db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hash(token));
  }
  /** A new login replaces the one this session left halfway. */
  startXLogin(token: string, state: string, verifier: string, vault: string): void {
    this.#db
      .prepare(
        `INSERT INTO x_logins (session_hash, state_hash, verifier, expires_at,vault) VALUES (?, ?, ?, ?,?)
         ON CONFLICT (session_hash) DO UPDATE SET state_hash = excluded.state_hash,
           vault=excluded.vault,verifier = excluded.verifier, expires_at = excluded.expires_at`,
      )
      .run(hash(token), hash(state), verifier, this.#now() + X_LOGIN_SECONDS, vault);
  }

  /** Only the session that started the login can finish it. */
  takeXLogin(token: string, state: string) {
    const row = this.#db
      .prepare(
        `DELETE FROM x_logins WHERE session_hash = ? AND state_hash = ? AND expires_at > ?
         RETURNING verifier,vault`,
      )
      .get(hash(token), hash(state), this.#now());
    return row && loginSchema.parse(row);
  }
}
