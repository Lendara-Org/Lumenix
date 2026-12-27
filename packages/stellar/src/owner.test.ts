import {
  Account,
  Keypair,
  nativeToScVal,
  rpc,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  OwnerClient,
  TESTNET,
  UnconfirmedTransaction,
  vaultAddress,
  type OwnerAction,
} from "./index.ts";
import { VAULT_ENTRY } from "./vault.fixture.ts";

const keypair = Keypair.random();
const OWNER = keypair.publicKey();
const VAULT = vaultAddress(OWNER);
const NOW = 1_798_000_000;

/** Only what each test uses is faked; anything else fails as undefined. */
function clientWith(fake: object): OwnerClient {
  return new OwnerClient(fake as rpc.Server, () => NOW);
}

function entry(val: object) {
  return { val };
}

describe("vaultAddress", () => {
  it("matches the vault that testnet created for a wallet", () => {
    expect(vaultAddress("GAZGFZ7VPLDFZLBN5LGPEE3MXZ4NMSOU5MKNNIPFPWX47PRRKYTB7UFI")).toBe(
      "CA3ZPAP6DQQTBVTAY67L4TZXAYSJVNNKFH7GAEFFIXXUW7EVLBGDDDWI",
    );
  });
});

describe("OwnerClient", () => {
  it("reads a wallet and keeps room for reserves and fees", async () => {
    const entries = [
      entry({ type: "account", account: { balance: 100_000_000n, numSubEntries: 1 } }),
      entry({ type: "trustline", trustLine: { balance: 7n } }),
    ];
    const read = (list: object[]) =>
      clientWith({ getLedgerEntries: () => Promise.resolve({ entries: list }) }).wallet(OWNER);

    await expect(read(entries)).resolves.toEqual({
      exists: true,
      spendable: 75_000_000n,
      aqua: 7n,
    });
    await expect(
      read([entry({ type: "account", account: { balance: 1n, numSubEntries: 0 } })]),
    ).resolves.toEqual({ exists: true, spendable: 0n, aqua: null });
    await expect(read([])).resolves.toEqual({ exists: false, spendable: 0n, aqua: null });
  });

  it("finds the owner's vault only once it exists", async () => {
    const val = xdr.LedgerEntryData.fromXdr(VAULT_ENTRY, "base64");
    const getContractData = vi.fn(() => Promise.resolve({ val }));
    const find = (entries: object[]) =>
      clientWith({
        getContractData,
        getLedgerEntries: () => Promise.resolve({ entries }),
      }).findVault(OWNER);

    await expect(find([])).resolves.toBeNull();
    expect(getContractData).not.toHaveBeenCalled();
    await expect(find([entry({})])).resolves.toMatchObject({ generation: 2 });
    expect(getContractData).toHaveBeenCalledWith(VAULT, expect.anything());
  });

  it.each<OwnerAction>([
    { kind: "allowAqua" },
    { kind: "createVault" },
    { kind: "revoke", vault: VAULT },
    { kind: "deposit", vault: VAULT, amount: 5n },
    { kind: "withdraw", vault: VAULT, token: TESTNET.assets.XLM.contract, amount: 5n },
    {
      kind: "setRules",
      vault: VAULT,
      rules: { operator: OWNER, maxPerTrade: 3n, budget: 9n, minRate: 400n, validUntil: NOW + 60 },
    },
  ])("prepares $kind unsigned, from the owner and with an expiry", async (action) => {
    const simulateTransaction = vi.fn(() =>
      Promise.resolve({
        _parsed: true,
        transactionData: new SorobanDataBuilder(),
        minResourceFee: "100",
        result: { auth: [], retval: xdr.ScVal.scvVoid() },
      }),
    );
    const client = clientWith({
      simulateTransaction,
      getAccount: () => Promise.resolve(new Account(OWNER, "7")),
    });

    const text = await client.prepare(OWNER, action);
    const transaction = TransactionBuilder.fromXdr(text, TESTNET.passphrase);
    expect(transaction.signatures).toHaveLength(0);
    expect(transaction).toMatchObject({
      source: OWNER,
      timeBounds: { maxTime: String(NOW + 300) },
    });
    expect(transaction.operations).toHaveLength(1);
    expect(simulateTransaction).toHaveBeenCalledTimes(action.kind === "allowAqua" ? 0 : 1);
  });

  it("confirms a transaction only when the network does", async () => {
    const client = clientWith({ getAccount: () => Promise.resolve(new Account(OWNER, "7")) });
    const signed = await client.prepare(OWNER, { kind: "allowAqua" });
    const { SUCCESS, FAILED, NOT_FOUND } = rpc.Api.GetTransactionStatus;
    const submit = (sent: string, status?: string) =>
      clientWith({
        sendTransaction: () => Promise.resolve({ status: sent, hash: "aa" }),
        pollTransaction: () => Promise.resolve({ status }),
      }).submit(signed);

    await expect(submit("PENDING", SUCCESS)).resolves.toBe("aa");
    await expect(submit("PENDING", FAILED)).rejects.toThrow("Nothing moved");
    await expect(submit("PENDING", NOT_FOUND)).rejects.toEqual(new UnconfirmedTransaction("aa"));
    await expect(submit("ERROR")).rejects.toThrow("rejected");
    await expect(submit("TRY_AGAIN_LATER")).rejects.toThrow("busy");
  });

  it("lists every kept event once, newest first, and skips unknown ones", async () => {
    const event = (ledger: number, name: string, data: object) => ({
      ledger,
      id: String(ledger),
      ledgerClosedAt: "2026-12-27T17:32:20Z",
      txHash: "aa",
      topic: [xdr.ScVal.scvSymbol(name), nativeToScVal(OWNER)],
      value: nativeToScVal(data),
    });
    const all = [
      event(1_500, "deposited", { amount: 10n }),
      event(12_000, "upgraded", {}),
      event(12_001, "swapped", { amount_in: 2n, amount_out: 900n }),
      event(24_000, "revoked", {}),
    ];
    const getEvents = ({ startLedger, endLedger = Infinity }: Record<string, number>) =>
      Promise.resolve({
        events: all.filter(
          ({ ledger }) => ledger >= (startLedger ?? 0) && ledger < Math.min(endLedger),
        ),
      });
    const client = clientWith({
      getEvents,
      getHealth: () => Promise.resolve({ latestLedger: 24_000, oldestLedger: 1_000 }),
    });

    const events = await client.activity(VAULT);
    expect(events.map(({ name }) => name)).toEqual(["revoked", "swapped", "deposited"]);
    expect(events[1]).toMatchObject({ amount_in: 2n, amount_out: 900n, txHash: "aa" });
  });
});
