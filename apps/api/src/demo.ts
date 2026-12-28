/**
 * Runs a simulated X post through the real parser, database, worker and
 * testnet contracts. Usage: pnpm demo:swap <VAULT_ID> "@Peep_Trade swap 2 XLM to AQUA"
 */
import { requireTestnet, reserveOperator } from "./runtime.ts";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { formatAmount } from "@peep/shared";
import { StellarGateway, TESTNET } from "@peep/stellar";
import { rpc, StrKey } from "@stellar/stellar-sdk";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./database.ts";
import { handleMention } from "./mentions.ts";
import { ORDER_ERRORS } from "./orders/errors.ts";
import { OrderStore, type Order } from "./orders/store.ts";
import { OrderWorker } from "./orders/worker.ts";

const print = (line: string) => process.stdout.write(`${line}\n`);
const now = () => Math.floor(Date.now() / 1000);

const [vault = "", text = ""] = parseArgs({ allowPositionals: true }).positionals;
if (!StrKey.isValidContract(vault) || !text) {
  throw new Error('Usage: pnpm demo:swap <VAULT_ID> "@Peep_Trade swap 2 XLM to AQUA"');
}
const config = loadConfig(process.env);
if (!config.OPERATOR_SECRET_KEY) throw new Error("Set OPERATOR_SECRET_KEY in .env");

process.umask(0o077);
const server = new rpc.Server(config.STELLAR_RPC_URL);
await requireTestnet(server);
const gateway = new StellarGateway(config.OPERATOR_SECRET_KEY, server);
if (gateway.operator !== TESTNET.operator) throw new Error("Unexpected Testnet operator");
const dir = resolve(import.meta.dirname, "../../../data");
const file = resolve(dir, "demo.db");
if (config.DATABASE_PATH === file) throw new Error("Demo database must be separate");
const db = openDatabase(file);
const lock = reserveOperator(resolve(dir, gateway.operator + ".lock"));
const store = new OrderStore(db, now);

print("DEMO MODE: X event simulated. Swaps are real, on testnet.");
const { owner, generation } = await gateway.readVault(vault);
// A wallet that already linked its real X account keeps it.
const authorId = store.xUserOf(owner) ?? `demo:${owner}`;
if (authorId.startsWith("demo:")) store.linkVault(owner, authorId, vault, generation);

const outcome = await handleMention(
  { source: "demo", sourceId: randomUUID(), authorId, text, postedAt: now() },
  { store, quote: (amountIn) => gateway.quote(amountIn), handle: config.X_BOT_HANDLE },
);

switch (outcome.kind) {
  case "refused":
    print(`Refused: ${outcome.reason}`);
    break;
  case "quote":
    print(`${xlm(outcome.amountIn)} is about ${aqua(outcome.amountOut)}`);
    break;
  case "status":
    print(outcome.order ? describe(outcome.order) : "No orders yet");
    break;
  case "order":
    print(describe(await settle(outcome.order)));
}
db.close();
lock.close();

async function settle(order: Order): Promise<Order> {
  const worker = new OrderWorker(store, gateway, {
    slippageBps: config.MAX_SLIPPAGE_BPS,
    orderTtlSeconds: config.ORDER_TTL_SECONDS,
    now,
    onError: () => print("Retrying after a network or validation error"),
  });
  const stop = new AbortController();
  const running = worker.run(stop.signal);
  let current = order;
  while (current.status === "pending" || current.status === "submitting") {
    await new Promise((resolve) => setTimeout(resolve, 500));
    current = store.get(order.id) ?? current;
  }
  stop.abort();
  await running;
  return current;
}

function describe(order: Order): string {
  const lines = [`Order ${String(order.id)}: ${order.status}`, `Amount: ${xlm(order.amountIn)}`];
  if (order.amountOut !== null) lines.push(`Received: ${aqua(order.amountOut)}`);
  if (order.error) lines.push(ORDER_ERRORS[order.error]);
  if (order.txHash) lines.push(`https://stellar.expert/explorer/testnet/tx/${order.txHash}`);
  return lines.join("\n");
}

function xlm(amount: bigint): string {
  return `${formatAmount(amount, TESTNET.assets.XLM.decimals)} XLM`;
}

function aqua(amount: bigint): string {
  return `${formatAmount(amount, TESTNET.assets.AQUA.decimals)} AQUA`;
}
