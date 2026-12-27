import { StellarGateway } from "@peep/stellar";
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
if (config.OPERATOR_SECRET_KEY) {
  const server = new rpc.Server(config.STELLAR_RPC_URL);
  const gateway = new StellarGateway(config.OPERATOR_SECRET_KEY, server);
  const orders = new OrderStore(db, now);
  const worker = new OrderWorker(orders, gateway, {
    slippageBps: config.MAX_SLIPPAGE_BPS,
    orderTtlSeconds: config.ORDER_TTL_SECONDS,
    now,
    onError: (error, order) => {
      app.log.error({ err: error, orderId: order.id }, "Order step failed; it will be retried");
    },
  });
  running.push(worker.run(stop.signal));
  app.log.info({ operator: gateway.operator }, "Order worker started");

  const { X_OAUTH_CLIENT_ID: clientId, X_OAUTH_CLIENT_SECRET: clientSecret } = config;
  if (config.X_BOT_LIVE && clientId && clientSecret && config.X_BOT_REFRESH_TOKEN) {
    const tokens = new XTokens(db, { clientId, clientSecret }, config.X_BOT_REFRESH_TOKEN, now);
    const bot = new Bot(
      {
        x: new XClient(tokens),
        mentions: new MentionStore(db, now),
        orders,
        quote: (amount) => gateway.quote(amount),
      },
      {
        handle: config.X_BOT_HANDLE,
        authors: config.X_ALLOWED_HANDLES,
        pollSeconds: config.X_POLL_SECONDS,
        orderTtlSeconds: config.ORDER_TTL_SECONDS,
        dailyMentions: config.X_DAILY_MENTIONS,
        now,
        onError: (error, step) => {
          app.log.error({ err: error, step }, "X step failed");
        },
      },
    );
    running.push(bot.run(stop.signal));
    app.log.info(
      { handle: config.X_BOT_HANDLE, authors: config.X_ALLOWED_HANDLES },
      "Bot is live on X",
    );
  }
} else {
  app.log.warn("OPERATOR_SECRET_KEY is not set, so no order will be executed");
}

// Let the current step finish, then close.
app.addHook("onClose", async () => {
  stop.abort();
  await Promise.all(running);
  db.close();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close());

await app.listen({ port: config.PORT, host: "127.0.0.1" });
