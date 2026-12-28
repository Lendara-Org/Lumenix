/** Obtain only public inputs for the local Wasm cycle. No transaction is signed or submitted. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseCommand } from "@peep/shared";
import { OwnerClient, TESTNET } from "@peep/stellar";
import {
  rpc,
  Keypair,
  xdr,
  Address,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
} from "@stellar/stellar-sdk";
import { requireTestnet } from "./src/runtime.ts";
import { minimumOutput } from "./src/orders/plan.ts";

const wireHash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const wasm = readFileSync("target/wasm32v1-none/release/peep_vault.wasm");
assert.equal(wireHash(wasm), TESTNET.vaultWasmHashes[0]);
const server = new rpc.Server(TESTNET.rpcUrl, { timeout: 20000 });
await requireTestnet(server);
const {
  legacy: { owner },
  assets,
  operator,
  aquarius: { pool },
  passphrase,
} = TESTNET;
const command = parseCommand("@peep swap 1 XLM to AQUA", { handle: "peep", assets });
assert(command.kind === "swap" && command.from === "XLM" && command.to === "AQUA");
const { amountIn } = command;
const quote = await new OwnerClient(server).quote(amountIn);
const minimum = minimumOutput(amountIn, quote, { minRateNum: 1n, minRateDen: 1n }, 100);
// Ask RPC which entries a pool swap touches. One getLedgerEntries call captures them together.
const operation = new Contract(pool).call(
  "swap",
  new Address(owner).toScVal(),
  nativeToScVal(0, { type: "u32" }),
  nativeToScVal(1, { type: "u32" }),
  nativeToScVal(amountIn, { type: "u128" }),
  nativeToScVal(minimum, { type: "u128" }),
);
const draft = new TransactionBuilder(await server.getAccount(owner), {
  fee: "10000",
  networkPassphrase: passphrase,
})
  .addOperation(operation)
  .setTimeout(60)
  .build();
const sim = await server.simulateTransaction(draft);
assert(rpc.Api.isSimulationSuccess(sim) && sim.result, "Unable to derive pool footprint");
assert.equal(scValToNative(sim.result.retval), quote, "Pool quote changed during capture");
const footprint = sim.transactionData.build().resources.footprint;
const keys = footprint.readOnly.concat(footprint.readWrite);
// The new vault has no AQUA balance yet. SAC reads issuer flags on the first transfer.
keys.push(
  xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({
      accountId: Keypair.fromPublicKey(assets.AQUA.issuer).xdrAccountId(),
    }),
  ),
);
const { entries, latestLedger } = await server.getLedgerEntries(...keys);
assert.equal(entries.length, keys.length);
const input = [
  latestLedger,
  Math.floor(Date.now() / 1000),
  wireHash(passphrase),
  owner,
  operator,
  pool,
  assets.XLM.contract,
  assets.AQUA.contract,
  amountIn,
  minimum,
  quote,
  ...entries.map(({ liveUntilLedgerSeq, key, val }) =>
    [liveUntilLedgerSeq ?? 0, key.toXdr("base64"), val.toXdr("base64")].join(" "),
  ),
].join("\n");
process.stdout.write(
  `Public Testnet ledger ${String(latestLedger)}. Local host with simulated wallet approvals.\n`,
);
const result = spawnSync("cargo", ["run", "--locked", "--quiet", "--example", "testnet_cycle"], {
  input,
  stdio: ["pipe", "inherit", "inherit"],
});
if (result.error) throw result.error;
assert.equal(result.status, 0, "Local cycle failed");
