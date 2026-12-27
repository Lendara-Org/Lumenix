import { createHash } from "node:crypto";
import { z } from "zod";

const AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
const API_URL = "https://api.x.com/2";
/** The least that X accepts to say who the user is. It cannot post. */
const SCOPES = "tweet.read users.read";
const TIMEOUT_MS = 10_000;

const tokenSchema = z.object({ access_token: z.string().min(1) });
const userSchema = z.object({
  data: z.object({ id: z.string().regex(/^\d+$/), username: z.string().regex(/^\w{1,15}$/) }),
});

export interface XUser {
  id: string;
  handle: string;
}

export interface XAppCredentials {
  clientId: string;
  clientSecret: string;
}

/** Asks X who the visitor is, with OAuth 2.0 and PKCE. */
export class XIdentity {
  readonly #credentials: XAppCredentials;
  readonly #redirectUri: string;
  readonly #fetch: typeof fetch;

  constructor(credentials: XAppCredentials, redirectUri: string, fetchFn: typeof fetch = fetch) {
    this.#credentials = credentials;
    this.#redirectUri = redirectUri;
    this.#fetch = fetchFn;
  }

  authorizeUrl(state: string, verifier: string): string {
    const query = new URLSearchParams({
      response_type: "code",
      client_id: this.#credentials.clientId,
      redirect_uri: this.#redirectUri,
      scope: SCOPES,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    // X expects %20 between scopes, not a plus sign.
    return `${AUTHORIZE_URL}?${query.toString().replaceAll("+", "%20")}`;
  }

  /** The token is used once, to read the id, and then revoked. It is never stored. */
  async identify(code: string, verifier: string): Promise<XUser> {
    const answer = await this.#post("/oauth2/token", {
      grant_type: "authorization_code",
      code,
      redirect_uri: this.#redirectUri,
      code_verifier: verifier,
    });
    const { access_token: token } = tokenSchema.parse(await answer.json());
    try {
      const response = await this.#fetch(`${API_URL}/users/me`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`X did not name the user: ${String(response.status)}`);
      const { data } = userSchema.parse(await response.json());
      return { id: data.id, handle: data.username };
    } finally {
      // If it fails, the token still expires in two hours.
      await this.#post("/oauth2/revoke", { token }).catch(() => undefined);
    }
  }

  async #post(path: string, body: Record<string, string>): Promise<Response> {
    const { clientId, clientSecret } = this.#credentials;
    const response = await this.#fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The answer may repeat secrets, so only its status is reported.
    if (!response.ok) throw new Error(`X refused ${path}: ${String(response.status)}`);
    return response;
  }
}
