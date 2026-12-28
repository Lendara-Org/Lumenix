import { requireTestnet, reserveOperator } from "./runtime.ts";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { StellarGateway, TESTNET } from "@peep/stellar";
import { rpc } from "@stellar/stellar-sdk";
import { Bot } from "./bot/bot.ts";
import { XClient } from "./bot/client.ts";
import { MentionStore } from "./bot/store.ts";
import { XTokens } from "./bot/tokens.ts";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./database.ts";
import { OrderStore } from "./orders/store.ts";
import { OrderWorker } from "./orders/worker.ts";
import { buildServer } from "./server.ts";

process.umask(0o077);
const config = loadConfig(process.env);
const now = () => Math.floor(Date.now() / 1000);
const db = openDatabase(config.DATABASE_PATH);
const app = buildServer(
  config,
  { db, now },
  {
    logger: {
      serializers: {
        // The query is left out: X sends its one-time code there.
        req: ({ method, url }) => ({ method, url: url.split("?", 1).join("") }),
      },
    },
  },
);
const stop = new AbortController();
const running: Promise<void>[] = [];
let lock: ReturnType<typeof reserveOperator> | undefined;
// Let the current step finish, then close.
app.addHook("onClose", async () => {
  stop.abort();
  await Promise.all(running);
  lock?.close();
  db.close();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close());
await app.listen({ port: config.PORT, host: "127.0.0.1" });
if (config.WORKER_ENABLED && config.OPERATOR_SECRET_KEY) {
  const server = new rpc.Server(config.STELLAR_RPC_URL);
  await requireTestnet(server);
  const gateway = new StellarGateway(config.OPERATOR_SECRET_KEY, server);
  if (gateway.operator !== TESTNET.operator) throw new Error("Unexpected Testnet operator");
  mkdirSync(join(import.meta.dirname, "../../../data"), { recursive: true, mode: 0o700 });
  lock = reserveOperator(join(import.meta.dirname, "../../../data", gateway.operator + ".lock"));
  const orders = new OrderStore(db, now);
  const worker = new OrderWorker(orders, gateway, {
    authors: config.X_ALLOWED_HANDLES,
    slippageBps: config.MAX_SLIPPAGE_BPS,
    orderTtlSeconds: config.ORDER_TTL_SECONDS,
    now,
    onError: (_error, order) => {
      app.log.error({ orderId: order.id }, "Order step failed; it will be retried");
    },
  });

  const { X_OAUTH_CLIENT_ID: clientId, X_OAUTH_CLIENT_SECRET: clientSecret } = config;
  if (
    config.X_BOT_LIVE &&
    config.X_BOT_ID &&
    clientId &&
    clientSecret &&
    config.X_BOT_REFRESH_TOKEN
  ) {
    const tokens = new XTokens(db, { clientId, clientSecret }, config.X_BOT_REFRESH_TOKEN, now);
    const mentions = new MentionStore(db, now);
    const bot = new Bot(
      {
        x: new XClient(tokens, fetch, {
          id: config.X_BOT_ID,
          handle: config.X_BOT_HANDLE,
          reserve: () => {
            mentions.reserve("identity", 1, 32);
          },
        }),
        mentions,
        orders,
        quote: (amount) => gateway.quote(amount),
      },
      {
        accountId: config.X_BOT_ID,
        handle: config.X_BOT_HANDLE,
        authors: config.X_ALLOWED_HANDLES,
        pollSeconds: config.X_POLL_SECONDS,
        orderTtlSeconds: config.ORDER_TTL_SECONDS,
        dailyMentions: config.X_DAILY_MENTIONS,
        now,
        onError: (_error, step) => {
          app.log.error({ step }, "X step failed");
        },
      },
    );
    await bot.verifyAccount();
    running.push(worker.run(stop.signal));
    running.push(bot.run(stop.signal));
    app.log.info({ handle: config.X_BOT_HANDLE }, "Bot is live on X");
  }
} else {
  app.log.info("Worker disabled");
}
