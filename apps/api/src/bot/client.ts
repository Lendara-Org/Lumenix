import { z } from "zod";
import type { BotTokens } from "./tokens.ts";

const API_URL = "https://api.x.com/2";
const TIMEOUT_MS = 10_000;
/** The smallest and largest page that X accepts. */
export const MIN_PAGE = 10;
const MAX_PAGE = 100;

const id = z.string().regex(/^\d{1,19}$/);
const meSchema = z.object({ data: z.object({ id, username: z.string() }) });
const pageSchema = z.object({
  data: z
    .array(
      z.object({
        id,
        text: z.string(),
        author_id: id,
        created_at: z.iso.datetime(),
        edit_history_tweet_ids: z.array(id).optional(),
      }),
    )
    .default([]),
  meta: z.object({ next_token: z.string().optional() }).optional(),
});
const createdSchema = z.object({ data: z.object({ id }) });

export interface Post {
  id: string;
  /** Every edit of a post has its own id but shares this one. */
  originalId: string;
  authorId: string;
  text: string;
  /** Unix seconds. */
  postedAt: number;
}

export interface MentionQuery {
  /** The account they mention. */
  handle: string;
  /** Only posts by these accounts. X does not return, or bill, any other. */
  authors: readonly string[];
  /** Newer than this post, or posted from this moment on (Unix seconds). */
  after: { id: string } | { time: number };
  /** Every post that X returns is billed. */
  limit: number;
}

/** What the bot needs from X. */
export interface XApi {
  me(): Promise<{ id: string; handle: string }>;
  /** Oldest first. */
  mentions(query: MentionQuery): Promise<Post[]>;
  reply(postId: string, text: string): Promise<string>;
}

/** X answered and did not do it. Any other error leaves the result unknown. */
export class XRefusal extends Error {
  readonly status: number;
  /** Unix seconds when X accepts requests again, if it said so. */
  readonly retryAt: number | null;

  constructor(status: number, retryAt: number | null) {
    super(`X refused the request: ${String(status)}`);
    this.name = "XRefusal";
    this.status = status;
    this.retryAt = retryAt;
  }
}

export class XClient implements XApi {
  readonly #tokens: BotTokens;
  #verifiedToken: string | undefined;
  readonly #identity:
    { id: string; handle: string; reserve: () => void | Promise<void> } | undefined;
  readonly #fetch: typeof fetch;

  constructor(
    tokens: BotTokens,
    fetchFn: typeof fetch = fetch,
    identity?: { id: string; handle: string; reserve: () => void | Promise<void> },
  ) {
    this.#identity = identity;
    this.#tokens = tokens;
    this.#fetch = fetchFn;
  }

  async me() {
    const { data } = meSchema.parse(await this.#request("/users/me"));
    return { id: data.id, handle: data.username };
  }

  async mentions({ handle, authors, after, limit }: MentionQuery): Promise<Post[]> {
    // Without a name the search would return, and bill, posts by anyone.
    if (authors.length === 0) return [];
    const from = authors.map((author) => `from:${author}`).join(" OR ");
    const posts: Post[] = [];
    let next: string | undefined;
    const seen = new Set<string>();
    // X sends the newest first, so every page is needed to begin with the oldest.
    do {
      const query = new URLSearchParams({
        query: `@${handle} (${from}) -is:retweet`,
        max_results: String(Math.min(MAX_PAGE, limit - posts.length)),
        "tweet.fields": "author_id,created_at,edit_history_tweet_ids",
        ...("id" in after
          ? { since_id: after.id }
          : { start_time: new Date(after.time * 1000).toISOString() }),
        ...(next && { pagination_token: next }),
      });
      const page = pageSchema.parse(
        await this.#request(`/tweets/search/recent?${query.toString()}`),
      );
      for (const post of page.data) {
        posts.push({
          id: post.id,
          originalId: post.edit_history_tweet_ids?.[0] ?? post.id,
          authorId: post.author_id,
          text: post.text,
          postedAt: Math.floor(Date.parse(post.created_at) / 1000),
        });
      }
      next = page.meta?.next_token;
      if (next && (!page.data.length || seen.has(next))) throw new Error("Invalid pagination");
      if (next) seen.add(next);
    } while (next && limit - posts.length >= MIN_PAGE);
    return posts.reverse();
  }

  async reply(postId: string, text: string): Promise<string> {
    const body = { text, reply: { in_reply_to_tweet_id: postId } };
    return createdSchema.parse(await this.#request("/tweets", body)).data.id;
  }

  async #request(path: string, body?: object): Promise<unknown> {
    let response = await this.#send(path, body);
    if (response.status === 401) {
      // X ended the token early. It did nothing, so asking again is safe.
      await this.#tokens.expire();
      response = await this.#send(path, body);
    }
    if (response.status >= 400 && response.status < 500) {
      const reset = Number(response.headers.get("x-rate-limit-reset"));
      throw new XRefusal(response.status, reset > 0 ? reset : null);
    }
    if (!response.ok) throw new Error(`X failed: ${String(response.status)}`);
    return response.json();
  }

  async #send(path: string, body?: object): Promise<Response> {
    const token = await this.#tokens.access();
    if (this.#identity && (path === "/users/me" || this.#verifiedToken !== token)) {
      await this.#identity.reserve();
      const response = await this.#fetch(`${API_URL}/users/me`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        if (response.status === 401) await this.#tokens.expire();
        throw new Error("X identity unavailable");
      }
      const { data } = meSchema.parse(await response.clone().json());
      if (
        data.id !== this.#identity.id ||
        data.username.toLowerCase() !== this.#identity.handle.toLowerCase()
      )
        throw new Error("Wrong X account");
      this.#verifiedToken = token;
      if (path === "/users/me") return response;
    }
    return this.#fetch(`${API_URL}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body && { "Content-Type": "application/json" }),
      },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }
}
