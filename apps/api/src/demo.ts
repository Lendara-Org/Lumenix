/**
 * Runs a simulated X post through the real parser, database, worker and
 * testnet contracts. Usage: pnpm demo:swap <VAULT_ID> "@Peep_Trade swap 2 XLM to AQUA"
 * A payment also needs --payee, the address that the name in the post stands for.
 */
import { requireTestnet, reserveOperator } from "./runtime.ts";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { formatAmount, parseCommand } from "@peep/shared";
import { StellarGateway, TESTNET, OwnerClient, trustedVault } from "@peep/stellar";
import { rpc, StrKey } from "@stellar/stellar-sdk";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./database.ts";
import { handleMention } from "./mentions.ts";
import { ORDER_ERRORS } from "./orders/errors.ts";
import { OrderStore, type Order } from "./orders/store.ts";
import { OrderWorker } from "./orders/worker.ts";

const print = (line: string) => process.stdout.write(`${line}\n`);
const now = () => Math.floor(Date.now() / 1000);

const {
  positionals: [vault = "", text = "", extra],
  values: { id, payee },
} = parseArgs({
  allowPositionals: true,
  options: { id: { type: "string" }, payee: { type: "string" } },
});
if (
  !StrKey.isValidContract(vault) ||
  !text ||
  extra !== undefined ||
  (payee !== undefined && !StrKey.isValidEd25519PublicKey(payee)) ||
  (id !== undefined && !/^[A-Za-z0-9_-]{1,80}$/.test(id))
) {
  throw new Error(
    'Usage: pnpm demo:swap <VAULT_ID> "@Peep_Trade swap 2 XLM to AQUA" [--id request-id] [--payee G...]',
  );
}
const config = loadConfig(process.env);
const command = parseCommand(text, { handle: config.X_BOT_HANDLE, assets: TESTNET.assets });
if (
  command.kind === "invalid" ||
  (command.kind === "send"
    ? command.asset !== "XLM" || !payee
    : command.kind !== "status" && (command.from !== "XLM" || command.to !== "AQUA"))
)
  throw new Error("Invalid Testnet command");
process.umask(0o077);
const server = new rpc.Server(config.STELLAR_RPC_URL);
await requireTestnet(server);
print("DEMO MODE: X event simulated. Swaps and payments are real, on testnet.");
if (command.kind === "quote") {
  const amountOut = await new OwnerClient(server).quote(command.amountIn);
  print(`${xlm(command.amountIn)} is about ${aqua(amountOut)}`);
} else {
  const dir = resolve(import.meta.dirname, "../../../data");
  const file = resolve(dir, "demo.db");
  if (config.DATABASE_PATH === file) throw new Error("Demo database must be separate");
  const db = openDatabase(file);
  try {
    const store = new OrderStore(db, now);
    if (command.kind === "status") {
      const order = store.demo(vault, id);
      if (order && (order.status === "submitting" || order.status === "unknown")) {
        await workerFor(store, operator()).reconcile(order.id);
      }
      print(order ? describe(store.get(order.id) ?? order) : "No orders yet");
    } else {
      const gateway = operator();
      const lock = reserveOperator(resolve(dir, gateway.operator + ".lock"));
      try {
        const sourceId = id ?? randomUUID();
        const existing = store.demoRequest(sourceId);
        if (
          existing &&
          (existing.vault !== vault ||
            existing.amountIn !== command.amountIn ||
            existing.payee !== (command.kind === "send" ? payee : null))
        )
          throw new Error("Demo ID belongs to another intent");
        const pending = store.inFlight() ?? store.unfinishedDemo(vault);
        if (pending && pending.id !== existing?.id)
          throw new Error(
            `Resolve order ${pending.sourceId} for ${pending.vault} with status before starting another`,
          );
        print(`Request ID: ${sourceId}`);
        const order = existing ?? (await createOrder(store, gateway, sourceId));
        const worker = workerFor(store, gateway);
        const until = now() + 90;
        let current = order;
        if (current.status === "unknown") await worker.reconcile(order.id);
        while ((current.status === "pending" || current.status === "submitting") && now() < until) {
          await worker.tick(order.id);
          current = store.get(order.id) ?? current;
          if (current.status === "pending" || current.status === "submitting")
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        print(describe(store.get(order.id) ?? current));
      } finally {
        lock.close();
      }
    }
  } finally {
    db.close();
  }
}

function operator() {
  if (!config.OPERATOR_SECRET_KEY) throw new Error("Set OPERATOR_SECRET_KEY in .env");
  const gateway = new StellarGateway(config.OPERATOR_SECRET_KEY, server);
  if (gateway.operator !== TESTNET.operator) throw new Error("Unexpected Testnet operator");
  return gateway;
}

async function createOrder(store: OrderStore, gateway: StellarGateway, sourceId: string) {
  const state = await gateway.readVault(vault);
  if (!trustedVault(state, state.owner)) throw new Error("Untrusted vault");
  const authorId = `demo:${state.owner}`;
  store.linkVault(state.owner, authorId, vault, state.generation);
  if (command.kind === "send" && payee)
    store.setPayee(state.owner, { handle: command.to, address: payee });
  const outcome = await handleMention(
    { source: "demo", sourceId, authorId, text, postedAt: now() },
    { store, quote: (amount) => gateway.quote(amount), handle: config.X_BOT_HANDLE },
  );
  if (outcome.kind !== "order") throw new Error("Cannot create demo order");
  return outcome.order;
}

function workerFor(store: OrderStore, gateway: StellarGateway) {
  return new OrderWorker(store, gateway, {
    slippageBps: config.MAX_SLIPPAGE_BPS,
    orderTtlSeconds: config.ORDER_TTL_SECONDS,
    now,
    onError: () => print("Retrying after a network or validation error"),
  });
}

function describe(order: Order): string {
  const lines = [
    `Request ID: ${order.sourceId}`,
    `Order ${String(order.id)}: ${order.status}`,
    `Amount: ${xlm(order.amountIn)}`,
  ];
  if (order.payee) lines.push(`To: ${order.payeeHandle ?? ""} ${order.payee}`);
  else if (order.amountOut !== null) lines.push(`Received: ${aqua(order.amountOut)}`);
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
