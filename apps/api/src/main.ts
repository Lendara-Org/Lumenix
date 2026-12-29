import { requireTestnet, reserveOperator } from "./runtime.ts";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { StellarGateway, TESTNET } from "@peep/stellar";
import { rpc } from "@stellar/stellar-sdk";
import { Trial } from "./bot/trial.ts";
import { Bot } from "./bot/bot.ts";
import { XClient } from "./bot/client.ts";
import { MentionStore } from "./bot/store.ts";
import { XTokens } from "./bot/tokens.ts";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./database.ts";
import { OrderStore } from "./orders/store.ts";
import { OrderWorker } from "./orders/worker.ts";
import { buildServer } from "./server.ts";
import { configurePayments } from "./payments/setup.ts";

process.umask(0o077);
const config = loadConfig(process.env);
const now = () => Math.floor(Date.now() / 1000);
const db = openDatabase(config.DATABASE_PATH);
const trial =
  config.X_TRIAL_WALLET && config.X_TRIAL_UNTIL
    ? new Trial(db, { wallet: config.X_TRIAL_WALLET, until: config.X_TRIAL_UNTIL, now })
    : undefined;
let mode: "monitor" | "execute" | "starting" = "starting";
const app = buildServer(
  config,
  { db, now, ...(trial && { trial }), ...(config.WORKER_ENABLED && { workerMode: () => mode }) },
  {
    logger: {
      serializers: {
        // The query is left out: X sends its one-time code there.
        req: ({ method, url }) => ({ method, url: url.split("?", 1).join("") }),
      },
    },
  },
);
configurePayments(app, config, db, now, process.env);
const stop = new AbortController();
const running: Promise<void>[] = [];
let lock: ReturnType<typeof reserveOperator> | undefined;
// Let the current step finish, then close.
app.addHook("onClose", async () => {
  trial?.stop();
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
  if (config.X_BOT_LIVE)
    lock = reserveOperator(join(import.meta.dirname, "../../../data", gateway.operator + ".lock"));
  const orders = new OrderStore(db, now);
  const worker = new OrderWorker(orders, gateway, {
    ...(config.X_TRIAL_UNTIL && { until: config.X_TRIAL_UNTIL }),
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
    const send = trial ? trial.transport(fetch) : fetch;
    const tokens = new XTokens(
      db,
      { clientId, clientSecret },
      config.X_BOT_REFRESH_TOKEN,
      now,
      send,
    );
    const mentions = new MentionStore(db, now);
    const x = new XClient(tokens, send, {
      id: config.X_BOT_ID,
      handle: config.X_BOT_HANDLE,
      reserve: () => {
        if (!trial) mentions.reserve("identity", 1, 32);
      },
    });
    const settings = {
      accountId: config.X_BOT_ID,
      handle: config.X_BOT_HANDLE,
      authors: config.X_ALLOWED_HANDLES,
      pollSeconds: config.X_POLL_SECONDS,
      orderTtlSeconds: config.ORDER_TTL_SECONDS,
      dailyMentions: config.X_DAILY_MENTIONS,
      now,
    };
    if (trial) {
      mode = "execute";
      running.push(
        trial
          .run({ ...settings, x, orders, worker }, stop.signal)
          .catch(() => {
            app.log.error("Bounded X run stopped after an error");
          })
          .then(async () => {
            lock?.close();
            lock = undefined;
            mode = "monitor";
            app.log.info("X stopped. Monitoring receipts only");
            await worker.run(stop.signal, "monitor");
          }),
      );
    } else {
      const bot = new Bot(
        { x, mentions, orders, quote: (amount) => gateway.quote(amount) },
        {
          ...settings,
          onError: (_error, step) => {
            app.log.error({ step }, "X step failed");
          },
        },
      );
      await bot.verifyAccount();
      mode = "execute";
      running.push(worker.run(stop.signal));
      running.push(bot.run(stop.signal));
      app.log.info("Bot is live on X");
    }
  } else {
    mode = "monitor";
    running.push(worker.run(stop.signal, "monitor"));
    app.log.info("Monitoring receipts only");
  }
} else {
  app.log.info("Worker disabled");
}
