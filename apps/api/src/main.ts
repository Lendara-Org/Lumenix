import { StellarGateway } from "@peep/stellar";
import { rpc } from "@stellar/stellar-sdk";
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
let worker = Promise.resolve();
if (config.OPERATOR_SECRET_KEY) {
  const server = new rpc.Server(config.STELLAR_RPC_URL);
  const gateway = new StellarGateway(config.OPERATOR_SECRET_KEY, server);
  worker = new OrderWorker(new OrderStore(db, now), gateway, {
    slippageBps: config.MAX_SLIPPAGE_BPS,
    orderTtlSeconds: config.ORDER_TTL_SECONDS,
    now,
    onError: (error, order) => {
      app.log.error({ err: error, orderId: order.id }, "Order step failed; it will be retried");
    },
  }).run(stop.signal);
  app.log.info({ operator: gateway.operator }, "Order worker started");
} else {
  app.log.warn("OPERATOR_SECRET_KEY is not set, so no order will be executed");
}

// Let the current step finish, then close.
app.addHook("onClose", async () => {
  stop.abort();
  await worker;
  db.close();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close());

await app.listen({ port: config.PORT, host: "127.0.0.1" });
