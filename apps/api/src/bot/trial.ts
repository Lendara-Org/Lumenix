import type { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { handleMention } from "../mentions.ts";
import type { OrderStore } from "../orders/store.ts";
import type { OrderWorker } from "../orders/worker.ts";
import { z } from "zod";
import type { XApi } from "./client.ts";
import { orderReply } from "./replies.ts";
import { MentionStore } from "./store.ts";

const page = z.object({
  data: z.array(z.unknown()).default([]),
  meta: z.object({ result_count: z.number().int().nonnegative() }),
});
/** Most units in 24 hours, for all the trials together. It leaves room to repeat one the same day. */
const DAILY = { identity: 5, read: 20, reply: 2 };
interface Limits {
  wallet: string;
  until: number;
  now: () => number;
}

interface Runtime {
  x: XApi;
  orders: OrderStore;
  worker: OrderWorker;
  authors: readonly string[];
  handle: string;
  accountId: string;
  pollSeconds: number;
}

/** One exact amount, whether it is swapped or sent. */
function isTrialCommand(text: string, handle: string): boolean {
  const [name = "", ...rest] = text.trim().toLowerCase().split(/\s+/);
  return (
    name === `@${handle.toLowerCase()}` &&
    /^(swap 2 xlm to aqua|send 2 (xlm|usdc) to @?\w{1,15})$/.test(rest.join(" "))
  );
}

/** A single opt-in Testnet run. A restart cannot reopen the same spending window. */
export class Trial {
  readonly #limits: Limits;
  readonly #usage: MentionStore;
  readonly #start: number;
  #closed = false;
  #verified = false;
  #claimed = false;
  #next = 0;
  #id?: number;
  #post?: string;
  #reply?: string;
  constructor(db: DatabaseSync, limits: Limits) {
    this.#limits = limits;
    this.#start = limits.now();
    this.#usage = new MentionStore(db, limits.now);
    if (limits.until <= this.#start || limits.until > this.#start + 600)
      throw new Error("Invalid trial window");
    db.prepare("INSERT INTO x_trials(deadline,started_at) VALUES (?,?)").run(
      limits.until,
      this.#start,
    );
  }
  active() {
    return !this.#closed && this.#limits.now() < this.#limits.until;
  }
  stop() {
    this.#closed = true;
  }
  live() {
    return this.active() && this.#verified && !this.#claimed;
  }
  canLink(wallet?: string) {
    return this.live() && (!wallet || wallet === this.#limits.wallet);
  }
  /** Wrap the transport itself, including OAuth and HTTP retries. No redirected calls. */
  transport(send: typeof fetch): typeof fetch {
    return async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const path = url.pathname;
      const revoke = path === "/2/oauth2/revoke";
      if (url.origin !== "https://api.x.com" || (!this.active() && !revoke))
        throw new Error("Trial closed");
      const request = () => send(input, { ...init, redirect: "error" });
      try {
        if (path === "/2/users/me") {
          this.#usage.reserve("identity", 1, DAILY.identity);
          if (this.#usage.used("identity") >= DAILY.identity) this.stop();
          return await request();
        }
        if (
          path === "/2/tweets/search/recent" &&
          this.live() &&
          url.searchParams.get("max_results") === "10"
        ) {
          const settle = this.#usage.reserve("read", 10, DAILY.read);
          const response = await request();
          if (!response.ok) throw new Error("Search unavailable");
          const { data, meta } = page.parse(await response.clone().json());
          const count = data.length;
          if (meta.result_count !== count) throw new Error("Inconsistent search count");
          settle(count);
          if (count >= 10) this.stop();
          return response;
        }
        if (path === "/2/tweets" && this.#claimed && this.#post && init?.method === "POST") {
          if (!this.#reply || init.body !== this.#reply) throw new Error("Unexpected trial reply");
          this.#usage.reserve("reply", 1, DAILY.reply);
          this.stop();
          return await request();
        }
        if (revoke || path === "/2/oauth2/token") return await request();
        throw new Error("Outside trial");
      } catch (error) {
        this.stop();
        throw error;
      }
    };
  }

  async run(runtime: Runtime, signal: AbortSignal) {
    try {
      while (!signal.aborted && this.active()) {
        await this.tick(runtime);
        if (this.active()) await sleep(1000, undefined, { signal }).catch(() => undefined);
      }
    } finally {
      this.stop();
    }
  }

  async tick(runtime: Runtime) {
    if (!this.active()) return;
    const { x, orders, worker, authors, handle, accountId, pollSeconds } = runtime;
    const { wallet, now } = this.#limits;
    if (!this.#verified) {
      const me = await x.me();
      if (me.id !== accountId || me.handle.toLowerCase() !== handle.toLowerCase())
        throw new Error("Unverified bot");
      this.#verified = true;
    }
    if (!this.active()) return;
    if (this.#id === undefined) {
      const author = orders.linkedAuthor(wallet);
      if (
        !author ||
        !authors.some((a) => a.toLowerCase() === author.handle.toLowerCase()) ||
        this.#claimed ||
        now() < this.#next
      )
        return;
      const earliest = Math.max(this.#start, author.linkedAt + 1);
      if (now() < earliest + 10) return;
      this.#next = now() + pollSeconds;
      const posts = await x.mentions({
        handle,
        authors: [author.handle],
        after: { time: earliest },
        limit: 10,
      });
      if (!this.active()) return;
      const post = posts.find(
        (p) =>
          p.authorId === author.id &&
          p.originalId === p.id &&
          p.postedAt >= earliest &&
          p.postedAt <= now() &&
          isTrialCommand(p.text, handle) &&
          !this.#usage.has(p.originalId),
      );
      if (!post) {
        if (posts.length) this.stop();
        return;
      }
      this.#claimed = true;
      const outcome = await handleMention(
        { ...post, source: "x", sourceId: post.originalId },
        { store: orders, handle, quote: () => Promise.reject(new Error("Not a quote")) },
      );
      if (
        outcome.kind !== "order" ||
        outcome.order.owner !== wallet ||
        outcome.order.amountIn !== 20_000_000n ||
        outcome.order.status !== "pending"
      ) {
        this.stop();
        return;
      }
      this.#id = outcome.order.id;
      this.#post = post.id;
      this.#usage.add(post, null);
    }
    if (!this.active()) return;
    await worker.tick(this.#id);
    const order = orders.get(this.#id);
    if (!order || !this.active()) {
      this.stop();
      return;
    }
    if (order.status === "submitting" || order.status === "pending") return;
    try {
      if (this.#post && order.status === "confirmed" && orders.authorized(order, authors)) {
        const text = orderReply(order);
        this.#reply = JSON.stringify({ text, reply: { in_reply_to_tweet_id: this.#post } });
        const reply = await x.reply(this.#post, text);
        this.#usage.sent(this.#post, reply);
      }
    } finally {
      this.stop();
    }
  }
}
