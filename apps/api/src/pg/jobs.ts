import { randomUUID, timingSafeEqual } from "node:crypto";
import type { Sql } from "postgres";
import type { FastifyInstance } from "fastify";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { StellarGateway, TESTNET } from "@peep/stellar";
import { Bot } from "../bot/bot.ts";
import { XClient } from "../bot/client.ts";
import { XTokens } from "../bot/tokens.ts";
import type { Config } from "../config.ts";
import { OrderWorker } from "../orders/worker.ts";
import { requireTestnet } from "../runtime.ts";
import { PgMentions } from "./mentions.ts";
import { PgOrders } from "./orders.ts";

export async function runExclusive(sql: Sql, now: () => number, job: () => Promise<void>) {
  const id = randomUUID();
  // Each invocation has a 60 second platform deadline. Reserve across cold starts.
  const lock =
    await sql`INSERT INTO peep.jobs VALUES('operator',${id},${now() + 90}) ON CONFLICT(name) DO UPDATE SET lease=excluded.lease,until_time=excluded.until_time WHERE peep.jobs.until_time<${now()}`;
  if (!lock.count) return false;
  try {
    await job();
    return true;
  } finally {
    await sql`DELETE FROM peep.jobs WHERE name='operator' AND lease=${id}`;
  }
}

export function registerJobs(
  app: FastifyInstance,
  sql: Sql,
  c: Config,
  now: () => number,
  secret: string,
) {
  if (secret.length < 32) throw new Error("Missing worker authentication");
  const expected = Buffer.from("Bearer " + secret);
  const orders = new PgOrders(sql, now);
  const mentions = new PgMentions(sql, now);
  const run = async (live: boolean) => {
    const receipt = live ? undefined : ((await orders.inFlight()) ?? (await orders.unknown()));
    if (!live && !receipt) return;
    const server = new rpc.Server(TESTNET.rpcUrl, { timeout: 8000 });
    await requireTestnet(server);
    // Read-only reconciliation requires no operator credential.
    const gateway = new StellarGateway(
      live && c.OPERATOR_SECRET_KEY ? c.OPERATOR_SECRET_KEY : Keypair.random().secret(),
      server,
    );
    const worker = new OrderWorker(orders, gateway, {
      authors: c.X_ALLOWED_HANDLES,
      now,
      slippageBps: c.MAX_SLIPPAGE_BPS,
      orderTtlSeconds: c.ORDER_TTL_SECONDS,
      onError: () => {
        throw new Error("Worker interrupted");
      },
    });
    if (!live) {
      if (receipt) await worker.reconcile(receipt.id);
      return;
    }
    if (
      !c.X_BOT_LIVE ||
      !c.WORKER_ENABLED ||
      !c.X_OAUTH_CLIENT_ID ||
      !c.X_OAUTH_CLIENT_SECRET ||
      !c.X_BOT_REFRESH_TOKEN ||
      !c.X_BOT_ID ||
      gateway.operator !== TESTNET.operator
    )
      throw new Error("Live mode unavailable");
    const tokens = new XTokens(
      sql,
      { clientId: c.X_OAUTH_CLIENT_ID, clientSecret: c.X_OAUTH_CLIENT_SECRET },
      c.X_BOT_REFRESH_TOKEN,
      now,
    );
    const x = new XClient(tokens, fetch, {
      id: c.X_BOT_ID,
      handle: c.X_BOT_HANDLE,
      reserve: async () => {
        await mentions.reserve("identity", 1, 32);
      },
    });
    const bot = new Bot(
      { x, mentions, orders, quote: (n) => gateway.quote(n) },
      {
        accountId: c.X_BOT_ID,
        handle: c.X_BOT_HANDLE,
        authors: c.X_ALLOWED_HANDLES,
        pollSeconds: c.X_POLL_SECONDS,
        orderTtlSeconds: c.ORDER_TTL_SECONDS,
        dailyMentions: c.X_DAILY_MENTIONS,
        now,
        onError: () => {
          throw new Error("Provider interrupted");
        },
      },
    );
    await bot.verifyAccount();
    await mentions.closeInterrupted();
    await bot.tick();
    // A new invocation has no in-memory retry timer. An old unknown
    // receipt must never starve new orders.
    const next = (await orders.inFlight()) ?? (await orders.nextPending());
    await worker.tick(next?.id);
    const active = await orders.inFlight();
    if (active) await worker.reconcile(active.id);
    await bot.flush();
  };
  app.route({
    method: ["GET", "POST"],
    url: "/jobs/worker",
    handler: async (req, res) => {
      const token = Buffer.from(req.headers.authorization ?? "");
      if (token.length !== expected.length || !timingSafeEqual(token, expected))
        return res.code(401).send({ error: "Unauthorized" });
      const live = req.method === "POST";
      if (live && !c.X_BOT_LIVE) return res.code(403).send({ error: "X disabled" });
      const started = await runExclusive(sql, now, () => run(live));
      return { started, mode: live ? "execute" : "monitor" };
    },
  });
}
