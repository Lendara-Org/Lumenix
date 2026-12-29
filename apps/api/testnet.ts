/** Read-only integration check. No environment file, signing or broadcasts. */
import assert from "node:assert/strict";
import { Keypair, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import { OwnerClient, StellarGateway, TESTNET, vaultAddress, transactionId } from "@peep/stellar";
import { requireTestnet } from "./src/runtime.ts";
import { openDatabase } from "./src/database.ts";
import { OrderStore } from "./src/orders/store.ts";
import { OrderWorker } from "./src/orders/worker.ts";
import { handleMention } from "./src/mentions.ts";

const server = new rpc.Server(TESTNET.rpcUrl);
await requireTestnet(server);
const client = new OwnerClient(server);
// The public trustline receipt identifies a funded account without a Peep vault.
// Only simulate the constructor. OwnerClient verifies its deterministic return address.
const trust = await server.getTransaction(
  "7cdf32266e40ea161d8979ec934db0247ee432f32be44c7b38125606c28a81c9",
);
assert(
  trust.status === rpc.Api.GetTransactionStatus.SUCCESS,
  "Trustline receipt outside RPC retention",
);
const fundingTx = TransactionBuilder.fromXdr(trust.envelopeXdr.toXdr("base64"), TESTNET.passphrase);
assert("source" in fundingTx);
const fresh = fundingTx.source;
assert.equal(await client.findVault(fresh), null);
const creation = await client.prepare(fresh, { kind: "createVault" });
assert.equal(TransactionBuilder.fromXdr(creation, TESTNET.passphrase).signatures.length, 0);
process.stdout.write("Unsigned vault constructor and deterministic address verified\n");
const samples = [
  {
    owner: "GDJ5253LITZRCRATGVGBOC32TGK4T7PLBMSZIAKPQ4NBFKZJGVQ5YX4P",
    hash: "c8ade51f0540d7eb3a55b18bac069532afe2c34de6c604867327e33e4ef116bc",
    out: 9136164877n,
  },
  {
    owner: TESTNET.legacy.owner,
    hash: "5cd5530f59aa575d41a1324f9162c46b84413868b12f21c29be9ae44234c2d5e",
    out: 9052225125n,
  },
];
const gateway = new StellarGateway(Keypair.random().secret(), server);
const blocked = () => {
  throw new Error("Read-only check");
};
gateway.submit = blocked;
gateway.prepareSwap = blocked;
for (const [i, { owner, hash, out }] of samples.entries()) {
  const id = vaultAddress(owner);
  const vault = await client.findVault(owner);
  assert.equal(vault?.wasmHash, TESTNET.vaultWasmHashes[i + 1]);
  assert((await client.wallet(owner)).exists);
  const events = await client.activity(id);
  assert(events.some((e) => e.txHash === hash && e.name === "swapped" && e.amount_out === out));
  for (const action of [
    { kind: "deposit", vault: id, amount: 1n },
    {
      kind: "setRules",
      vault: id,
      rules: {
        operator: TESTNET.operator,
        maxPerTrade: 1n,
        budget: 2n,
        minRate: 1n,
        validUntil: Math.floor(Date.now() / 1000) + 3600,
      },
    },
    { kind: "revoke", vault: id },
  ] as const) {
    const unsigned = await client.prepare(owner, action);
    assert.equal(TransactionBuilder.fromXdr(unsigned, TESTNET.passphrase).signatures.length, 0);
  }
  const draft = await client.prepare(owner, {
    kind: "withdraw",
    vault: id,
    token: TESTNET.assets.XLM.contract,
    amount: 1n,
  });
  assert.equal(TransactionBuilder.fromXdr(draft, TESTNET.passphrase).signatures.length, 0);
  const now = () => Math.floor(Date.now() / 1000);
  const db = openDatabase(":memory:");
  const store = new OrderStore(db, now);
  store.linkVault(owner, "sample", id, 1);
  const outcome = await handleMention(
    {
      source: "demo",
      sourceId: hash,
      authorId: "sample",
      text: "@peep swap 2 XLM to AQUA",
      postedAt: now(),
    },
    { store, handle: "peep", quote: (amount) => gateway.quote(amount) },
  );
  assert(outcome.kind === "order");
  const result = await server.getTransaction(hash);
  assert(
    result.status === rpc.Api.GetTransactionStatus.SUCCESS,
    "Historical transaction outside RPC retention",
  );
  const xdr = result.envelopeXdr.toXdr("base64");
  assert.equal(transactionId(xdr), hash);
  // Import the public historical receipt into a synthetic queue. Never send the envelope.
  db.prepare(
    "UPDATE orders SET status='unknown',tx_hash=?,tx_xdr=?,nonce='0',min_out='1',tx_expires_at=?,submitted_at=? WHERE id=?",
  ).run(hash, xdr, result.createdAt + 60, result.createdAt, outcome.order.id);
  await new OrderWorker(store, gateway, {
    slippageBps: 100,
    orderTtlSeconds: 300,
    now,
    onError: blocked,
  }).tick();
  assert.equal(store.get(outcome.order.id)?.amountOut, out);
  db.close();
  process.stdout.write(
    `${id.slice(0, 6)}: unsigned deposit, policy, revocation and withdrawal simulations, receipt ${hash.slice(0, 8)} and owner event verified\n`,
  );
}
assert((await client.quote(10_000_000n)) > 0n);
