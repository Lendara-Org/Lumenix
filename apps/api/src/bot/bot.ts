import { setTimeout as sleep } from "node:timers/promises";
import { ContractRefusal, type SwapGateway } from "@peep/stellar";
import { handleMention, type MentionOutcome } from "../mentions.ts";
import type { OrderQueue, BotBackend } from "../persistence.ts";
import { MIN_PAGE, XRefusal, type Post, type XApi } from "./client.ts";
import { NO_PRICE, orderReply, quoteReply, refusalReply } from "./replies.ts";
import type { NextReply } from "./store.ts";

const TICK_MS = 1_000;
/** Wait after an error, unless X says when to come back. */
const BACKOFF_SECONDS = 60;

export interface BotOptions {
  accountId: string;
  handle: string;
  /** The only accounts whose posts are read. */
  authors: readonly string[];
  pollSeconds: number;
  /** A post older than this is never read or run. */
  orderTtlSeconds: number;
  /** Mentions read in 24 hours. It limits what the bot can spend. */
  dailyMentions: number;
  /** Unix seconds. */
  now: () => number;
  onError: (error: unknown, step: "read" | "reply") => void;
}

interface BotDeps {
  x: XApi;
  mentions: BotBackend;
  orders: OrderQueue;
  quote: SwapGateway["quote"];
}

/** Reads mentions, hands them to the orders and answers when they finish. */
export class Bot {
  readonly #deps: BotDeps;
  readonly #options: BotOptions;
  #checked = false;
  #readAt = 0;
  #replyAt = 0;

  constructor(deps: BotDeps, options: BotOptions) {
    this.#deps = deps;
    this.#options = options;
  }

  async run(signal: AbortSignal): Promise<void> {
    await this.#deps.mentions.closeInterrupted();
    while (!signal.aborted) {
      await this.tick();
      await sleep(TICK_MS, undefined, { signal }).catch(() => undefined);
    }
  }

  async tick(): Promise<void> {
    if (!this.#options.authors.length) return;
    const { now, pollSeconds, onError } = this.#options;
    if (now() >= this.#readAt) {
      this.#readAt = now() + pollSeconds;
      try {
        await this.#read();
      } catch (error) {
        this.#readAt = this.#retryAt(error);
        onError(error, "read");
        if (!this.#checked) return;
      }
    }
    if (now() >= this.#replyAt) {
      try {
        await this.#reply();
      } catch (error) {
        this.#replyAt = this.#retryAt(error);
        onError(error, "reply");
      }
    }
  }

  #retryAt(error: unknown): number {
    const later = this.#options.now() + BACKOFF_SECONDS;
    return error instanceof XRefusal && error.retryAt ? Math.max(error.retryAt, later) : later;
  }

  async #read(): Promise<void> {
    const { x, mentions } = this.#deps;
    const { now, orderTtlSeconds, dailyMentions } = this.#options;
    const limit = dailyMentions - (await mentions.readToday());
    if (limit < MIN_PAGE) return;

    await this.verifyAccount();
    const oldest = now() - orderTtlSeconds;
    const latest = await mentions.latest();
    const after = latest && latest.postedAt > oldest ? { id: latest.id } : { time: oldest };
    const { handle, authors } = this.#options;
    const settle = await mentions.reserve("read", limit, dailyMentions);
    let posts: Post[];
    try {
      posts = await x.mentions({ handle, authors, after, limit });
    } catch (error) {
      // One failed search must not use up the day. X does not bill a search it refuses.
      // Otherwise nobody knows, so a small page is counted.
      await settle(error instanceof XRefusal ? 0 : MIN_PAGE);
      throw error;
    }
    await settle(posts.length);
    for (const post of posts) {
      // An edited post comes back with a new id, but it is still one order.
      if (
        !(await mentions.has(post.originalId)) &&
        post.postedAt <= now() &&
        post.postedAt >= oldest
      )
        await this.#handle(post);
      await mentions.advance(post);
    }
  }

  /** The replies must come from the right account. */
  async verifyAccount(): Promise<void> {
    if (this.#checked) return;
    const { handle, id } = await this.#deps.x.me();
    if (
      id !== this.#options.accountId ||
      handle.toLowerCase() !== this.#options.handle.toLowerCase()
    ) {
      throw new Error(`X_BOT_HANDLE is not the account of the bot, which is ${handle}`);
    }
    this.#checked = true;
  }

  async #handle(post: Post): Promise<void> {
    const { mentions, orders, quote } = this.#deps;
    const { originalId: sourceId, authorId, text, postedAt } = post;
    let outcome: MentionOutcome;
    try {
      outcome = await handleMention(
        { source: "x", sourceId, authorId, text, postedAt },
        { store: orders, quote, handle: this.#options.handle },
      );
    } catch (error) {
      // The pool cannot quote that amount. Any other error is tried again later.
      if (!(error instanceof ContractRefusal)) throw error;
      await mentions.add(post, { text: NO_PRICE });
      return;
    }
    const invite = outcome.kind === "refused" && outcome.reason === "NOT_LINKED";
    await mentions.add(post, await this.#next(outcome, authorId), invite);
  }

  async #next(outcome: MentionOutcome, authorId: string): Promise<NextReply> {
    const { mentions, orders } = this.#deps;
    switch (outcome.kind) {
      case "order":
        return { orderId: outcome.order.id };
      case "quote":
        return { text: quoteReply(outcome.amountIn, outcome.amountOut) };
      case "status":
        return { text: orderReply(outcome.order) };
      case "refused": {
        const { reason } = outcome;
        // People may just be talking about the bot.
        if (reason === "NOT_ADDRESSED") return null;
        const silent =
          reason === "NOT_LINKED"
            ? await mentions.wasInvited(authorId)
            : !(await orders.findAccount(authorId)) &&
              !(await orders.findAccount(authorId, "USDC"));
        return silent ? null : { text: refusalReply(reason, this.#options.handle) };
      }
    }
  }

  async flush() {
    await this.#reply();
  }
  async #reply(): Promise<void> {
    const { x, mentions, orders } = this.#deps;
    for (const { originalId, orderId } of await mentions.waiting()) {
      const order = await orders.get(orderId);
      if (order && order.status !== "pending" && order.status !== "submitting") {
        await mentions.ready(originalId, orderReply(order));
      }
    }
    if (
      !(await mentions.hasReady()) ||
      (await mentions.used("reply")) >= this.#options.dailyMentions
    )
      return;
    await this.verifyAccount();
    await mentions.reserve("reply", 1, this.#options.dailyMentions);
    const reply = await mentions.takeReply();
    if (!reply) return;
    try {
      await mentions.sent(reply.originalId, await x.reply(reply.postId, reply.text));
    } catch (error) {
      const refused = error instanceof XRefusal;
      const state = !refused ? "unknown" : error.status === 429 ? "ready" : "failed";
      await mentions.notSent(reply.originalId, state);
      throw error;
    }
  }
}
