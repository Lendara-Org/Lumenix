import { createHash, createCipheriv, createDecipheriv, randomBytes, hkdfSync } from "node:crypto";
import type { Sql } from "postgres";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { XAppCredentials } from "../auth/x.ts";

const TOKEN_URL = "https://api.x.com/2/oauth2/token";
const TIMEOUT_MS = 10_000;
/** Renew this many seconds before the access token expires. */
const MARGIN_SECONDS = 60;

const rowSchema = z.object({
  seed_hash: z.string(),
  access_token: z.string(),
  refresh_token: z.string(),
  expires_at: z.number(),
});
const answerSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
});

export interface BotTokens {
  access(): Promise<string>;
  /** The next call to `access` asks X for a new token. */
  expire(): void | Promise<void>;
}

/**
 * The bot's own X session. X gives a new refresh token on every use and cancels
 * the old one, so the new pair is saved before anything else happens. The one
 * in the environment only starts the chain; changing it starts another.
 */
export class XTokens implements BotTokens {
  readonly #db: DatabaseSync | Sql;
  readonly #initial: string;
  readonly #app: XAppCredentials;
  readonly #seed: string;
  readonly #key: Buffer;
  readonly #now: () => number;
  readonly #fetch: typeof fetch;

  constructor(
    db: DatabaseSync | Sql,
    app: XAppCredentials,
    refreshToken: string,
    now: () => number,
    fetchFn: typeof fetch = fetch,
  ) {
    this.#db = db;
    this.#app = app;
    this.#now = now;
    this.#fetch = fetchFn;
    this.#seed = createHash("sha256").update(refreshToken).digest("hex");
    this.#key = Buffer.from(
      hkdfSync("sha256", refreshToken, app.clientSecret, "peep/x-tokens/v1", 32),
    );
    this.#initial = refreshToken;
    if (typeof db === "function") return;
    const stored = this.#row();
    if (stored?.seed_hash !== this.#seed) this.#save("", refreshToken, 0);
    else if (!stored.refresh_token.startsWith("v1."))
      this.#save(stored.access_token, stored.refresh_token, stored.expires_at);
  }
  #seal(text: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return "v1." + Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
  }
  #open(text: string) {
    if (!text.startsWith("v1.")) throw new Error("Invalid token storage");
    const raw = Buffer.from(text.slice(3), "base64url");
    const cipher = createDecipheriv("aes-256-gcm", this.#key, raw.subarray(0, 12));
    cipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString("utf8");
  }

  async access(): Promise<string> {
    const db = this.#db;
    if (typeof db === "function") {
      await db`INSERT INTO peep.tokens VALUES(true,${this.#seed},${this.#seal("")},${this.#seal(this.#initial)},0)
      ON CONFLICT(singleton) DO UPDATE SET seed_hash=excluded.seed_hash,access_token=excluded.access_token,refresh_token=excluded.refresh_token,expires_at=0 WHERE peep.tokens.seed_hash<>excluded.seed_hash`;
    }
    const row =
      typeof db === "function"
        ? rowSchema.parse(
            (
              await db`SELECT seed_hash,access_token,refresh_token,expires_at::float8 AS expires_at FROM peep.tokens WHERE seed_hash=${this.#seed}`
            )[0],
          )
        : this.#row();
    if (!row) throw new Error("The bot has no X token");
    if (row.expires_at - MARGIN_SECONDS > this.#now()) return this.#open(row.access_token);

    // Never reuse a refresh token whose exchange may already have succeeded.
    const claimed =
      typeof db === "function"
        ? {
            changes: (
              await db`UPDATE peep.tokens SET expires_at=-1 WHERE expires_at>=0 AND refresh_token=${row.refresh_token} AND seed_hash=${this.#seed}`
            ).count,
          }
        : db
            .prepare(
              "UPDATE x_bot_token SET expires_at=-1 WHERE expires_at>=0 AND refresh_token=? AND seed_hash=?",
            )
            .run(row.refresh_token, this.#seed);
    if (!claimed.changes) throw new Error("Uncertain X token rotation. Replace the seed.");
    const { clientId, clientSecret } = this.#app;
    const response = await this.#fetch(TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: this.#open(row.refresh_token),
      }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The answer may repeat secrets, so only its status is reported.
    if (!response.ok) throw new Error(`X refused the bot's token: ${String(response.status)}`);
    const next = answerSchema.parse(await response.json());
    if (typeof db === "function") {
      const changed =
        await db`UPDATE peep.tokens SET access_token=${this.#seal(next.access_token)},refresh_token=${this.#seal(next.refresh_token)},expires_at=${this.#now() + next.expires_in} WHERE seed_hash=${this.#seed} AND expires_at=-1 AND refresh_token=${row.refresh_token}`;
      if (!changed.count) throw new Error("Rotation superseded");
    } else this.#save(next.access_token, next.refresh_token, this.#now() + next.expires_in);
    return next.access_token;
  }

  async expire(): Promise<void> {
    if (typeof this.#db === "function") {
      await this
        .#db`UPDATE peep.tokens SET expires_at=0 WHERE seed_hash=${this.#seed} AND expires_at>=0`;
      return;
    }
    this.#db.prepare("UPDATE x_bot_token SET expires_at = 0 WHERE expires_at>=0").run();
  }

  #row() {
    if (typeof this.#db === "function") throw new Error("SQLite only");
    const row = this.#db.prepare("SELECT * FROM x_bot_token").get();
    return row && rowSchema.parse(row);
  }

  #save(access: string, refresh: string, expiresAt: number): void {
    if (typeof this.#db === "function") throw new Error("SQLite only");
    this.#db
      .prepare(
        `INSERT INTO x_bot_token (id, seed_hash, access_token, refresh_token, expires_at)
         VALUES (1, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET seed_hash = excluded.seed_hash,
           access_token = excluded.access_token, refresh_token = excluded.refresh_token,
           expires_at = excluded.expires_at`,
      )
      .run(this.#seed, this.#seal(access), this.#seal(refresh), expiresAt);
  }
}
