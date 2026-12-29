import {
  Account,
  Address,
  Asset,
  Keypair,
  nativeToScVal,
  rpc,
  scValToNative,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  OwnerClient,
  canonicalVaultAddress,
  replacementVaultAddress,
  TESTNET,
  UnconfirmedTransaction,
  vaultAddress,
  assetAt,
  NO_SWAPS_RATE,
  usdcVaultAddress,
  type OwnerAction,
} from "./index.ts";
import { VAULT_ENTRY } from "./vault.fixture.ts";

const OWNER: string = TESTNET.legacy.owner;
const VAULT = vaultAddress(OWNER);
const NOW = 1_798_000_000;
const AQUA_LINE = new Asset("AQUA", TESTNET.assets.AQUA.issuer).toTrustLineXdrObject();
const USDC_LINE = new Asset("USDC", TESTNET.assets.USDC.issuer).toTrustLineXdrObject();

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
      entry({
        type: "account",
        account: { balance: 100_000_000n, ext: { type: "v0" }, numSubEntries: 1 },
      }),
      entry({
        type: "trustline",
        trustLine: { asset: AQUA_LINE, balance: 7n, flags: 1, limit: 500n, ext: { type: "v0" } },
      }),
    ];
    const read = (list: object[]) =>
      clientWith({ getLedgerEntries: () => Promise.resolve({ entries: list }) }).wallet(OWNER);

    await expect(read(entries)).resolves.toEqual({
      exists: true,
      total: 100_000_000n,
      spendable: 74_000_000n,
      aqua: 7n,
      usdc: null,
    });
    await expect(
      read([
        entry({ type: "account", account: { balance: 1n, ext: { type: "v0" }, numSubEntries: 0 } }),
      ]),
    ).resolves.toEqual({ exists: true, total: 1n, spendable: 0n, aqua: null, usdc: null });
    await expect(read([])).resolves.toEqual({
      exists: false,
      total: 0n,
      spendable: 0n,
      aqua: null,
      usdc: null,
    });
  });

  it("finds the owner's vault only once it exists", async () => {
    const val = xdr.LedgerEntryData.fromXdr(VAULT_ENTRY, "base64");
    const getContractData = vi.fn(() => Promise.resolve({ val }));
    const find = (entries: object[]) =>
      clientWith({
        getContractData,
        getLedgerEntries: () => Promise.resolve({ entries }),
      }).findVault(OWNER);

    await expect(find([])).rejects.toThrow("unavailable");
    await expect(
      clientWith({ getLedgerEntries: () => Promise.resolve({ entries: [] }) }).findVault(
        Keypair.random().publicKey(),
      ),
    ).resolves.toBeNull();
    expect(VAULT).toBe(TESTNET.legacy.vault);
    expect(getContractData).not.toHaveBeenCalled();
    await expect(find([entry({})])).resolves.toMatchObject({ generation: 2 });
    expect(getContractData).toHaveBeenCalledWith(VAULT, expect.anything());
  });

  it("refuses creation if the RPC reports a different contract address", async () => {
    const client = clientWith({
      getAccount: () => Promise.resolve(new Account(OWNER, "7")),
      simulateTransaction: () =>
        Promise.resolve({
          _parsed: true,
          transactionData: new SorobanDataBuilder(),
          minResourceFee: "100",
          result: { auth: [], retval: new Address(TESTNET.aquarius.pool).toScVal() },
        }),
    });
    await expect(client.prepare(OWNER, { kind: "createVault" })).rejects.toThrow(
      "Unexpected vault address",
    );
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
      rules: {
        operator: TESTNET.operator,
        maxPerTrade: 3n,
        budget: 9n,
        minRate: 400n,
        validUntil: NOW + 60,
      },
    },
  ])("prepares $kind unsigned, from the owner and with an expiry", async (action) => {
    const simulateTransaction = vi.fn(() =>
      Promise.resolve({
        _parsed: true,
        transactionData: new SorobanDataBuilder(),
        minResourceFee: "100",
        result: {
          auth: [],
          retval:
            action.kind === "createVault"
              ? new Address(canonicalVaultAddress(OWNER)).toScVal()
              : xdr.ScVal.scvVoid(),
        },
      }),
    );
    const client = clientWith({
      getContractData: () =>
        Promise.resolve({ val: xdr.LedgerEntryData.fromXdr(VAULT_ENTRY, "base64") }),
      simulateTransaction,
      getLedgerEntries: () =>
        Promise.resolve({
          entries: [
            entry({
              type: "account",
              account: { balance: 100_000_000n, ext: { type: "v0" }, numSubEntries: 1 },
            }),
            entry({
              type: "trustline",
              trustLine: {
                asset: AQUA_LINE,
                ext: { type: "v0" },
                flags: 1,
                balance: 0n,
                limit: 500n,
              },
            }),
          ],
        }),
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
    const envelopeXdr = TransactionBuilder.fromXdr(signed, TESTNET.passphrase).toEnvelope();
    const hash = Buffer.from(
      TransactionBuilder.fromXdr(signed, TESTNET.passphrase).hash(),
    ).toString("hex");
    const submit = (sent: string, status?: string) =>
      clientWith({
        sendTransaction: () => Promise.resolve({ status: sent, hash }),
        pollTransaction: () => Promise.resolve({ status, txHash: hash, envelopeXdr }),
      }).submit(signed);

    await expect(submit("PENDING", SUCCESS)).resolves.toBe(hash);
    await expect(submit("PENDING", FAILED)).rejects.toThrow("failed");
    await expect(submit("PENDING", NOT_FOUND)).rejects.toEqual(new UnconfirmedTransaction(hash));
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

it("refuses a different owner's vault even when the hash is trusted", async () => {
  const val = xdr.LedgerEntryData.fromXdr(VAULT_ENTRY, "base64");
  const client = clientWith({
    getLedgerEntries: () => Promise.resolve({ entries: [{ val }] }),
    getContractData: () => Promise.resolve({ val }),
  });
  await expect(client.findVault(Keypair.random().publicKey())).rejects.toThrow();
});
it("preserves the locally computed hash when submission loses its response", async () => {
  const client = clientWith({
    getAccount: () => Promise.resolve(new Account(OWNER, "7")),
    sendTransaction: () => Promise.reject(new Error("timeout")),
  });
  const xdr = await client.prepare(OWNER, { kind: "allowAqua" });
  const hash = Buffer.from(TransactionBuilder.fromXdr(xdr, TESTNET.passphrase).hash()).toString(
    "hex",
  );
  await expect(client.submit(xdr)).rejects.toMatchObject({ hash });
});

it("rejects an unpinned operator before simulation", async () => {
  const val = xdr.LedgerEntryData.fromXdr(VAULT_ENTRY, "base64");
  const client = clientWith({ getContractData: () => Promise.resolve({ val }) });
  await expect(
    client.prepare(OWNER, {
      kind: "setRules",
      vault: VAULT,
      rules: { operator: OWNER, maxPerTrade: 1n, budget: 2n, minRate: 10n, validUntil: NOW + 3600 },
    }),
  ).rejects.toThrow("Unsafe policy");
});
it("follows event cursors within the current ledger window", async () => {
  const event = (i: number) => ({
    ledger: 50,
    id: String(i),
    ledgerClosedAt: "2026-12-27T17:32:20Z",
    txHash: "aa",
    topic: [xdr.ScVal.scvSymbol("deposited")],
    value: nativeToScVal({ amount: 1n }),
  });
  const getEvents = vi
    .fn()
    .mockResolvedValueOnce({
      events: Array.from({ length: 100 }, (_, i) => event(i)),
      cursor: "more",
    })
    .mockResolvedValueOnce({ events: [event(100)] });
  const client = clientWith({
    getHealth: () => Promise.resolve({ latestLedger: 100, oldestLedger: 1 }),
    getEvents,
  });
  const events = await client.activity(VAULT);
  expect(events).toHaveLength(101);
  expect(events[0]?.id).toBe("100");
  expect(getEvents.mock.calls[1]?.[0]).toMatchObject({ cursor: "more" });
});

it("requires a complete RPC window to rule out inclusion after expiry", async () => {
  const lookup = (oldestLedgerCloseTime: number, latestLedgerCloseTime: number) =>
    clientWith({
      getTransaction: () =>
        Promise.resolve({
          status: rpc.Api.GetTransactionStatus.NOT_FOUND,
          oldestLedgerCloseTime,
          latestLedgerCloseTime,
        }),
    }).reconcile("hash", NOW, NOW + 300);
  await expect(lookup(NOW + 1, NOW + 301)).rejects.toBeInstanceOf(UnconfirmedTransaction);
  await expect(lookup(NOW, NOW + 300)).rejects.toBeInstanceOf(UnconfirmedTransaction);
  await expect(lookup(NOW, NOW + 301)).rejects.toMatchObject({ kind: "rejected" });
});

it("refreshes just the new ledger window without losing earlier events", async () => {
  const getHealth = vi
    .fn()
    .mockResolvedValueOnce({ oldestLedger: 1, latestLedger: 100 })
    .mockResolvedValueOnce({ oldestLedger: 1, latestLedger: 110 });
  const getEvents = vi
    .fn()
    .mockResolvedValueOnce({
      events: [
        {
          ledger: 90,
          id: "e",
          ledgerClosedAt: "2026-12-27T17:32:20Z",
          txHash: "aa",
          topic: [xdr.ScVal.scvSymbol("revoked")],
          value: nativeToScVal({}),
        },
      ],
    })
    .mockResolvedValueOnce({ events: [] });
  const client = clientWith({ getHealth, getEvents });
  expect(await client.activity(VAULT)).toHaveLength(1);
  expect(await client.activity(VAULT)).toHaveLength(1);
  expect(getEvents.mock.calls[1]?.[0]).toMatchObject({ startLedger: 101 });
});

it.each([
  [],
  [
    entry({
      type: "trustline",
      trustLine: { asset: AQUA_LINE, ext: { type: "v0" }, balance: 0n, flags: 2, limit: 500n },
    }),
  ],
  [
    entry({
      type: "trustline",
      trustLine: { asset: AQUA_LINE, ext: { type: "v0" }, balance: 500n, flags: 1, limit: 500n },
    }),
  ],
])("refuses a deposit when the wallet can no longer receive AQUA %#", async (...lines) => {
  const client = clientWith({
    getContractData: () =>
      Promise.resolve({ val: xdr.LedgerEntryData.fromXdr(VAULT_ENTRY, "base64") }),
    getLedgerEntries: () =>
      Promise.resolve({
        entries: [
          entry({
            type: "account",
            account: { balance: 100_000_000n, ext: { type: "v0" }, numSubEntries: 1 },
          }),
          ...lines,
        ],
      }),
  });
  await expect(
    client.prepare(OWNER, { kind: "deposit", vault: VAULT, amount: 1n }),
  ).rejects.toMatchObject({ code: 13 });
});

describe("recipients", () => {
  const payee = Keypair.random().publicKey();
  // The fixture is an earlier build, which cannot pay.
  const vaultWith = (wasmHash: string) => {
    const val = xdr.LedgerEntryData.fromXdr(VAULT_ENTRY, "base64");
    if (val.type !== "contractData" || val.contractData.val.type !== "scvContractInstance")
      throw new Error("Bad fixture");
    const { executable } = val.contractData.val.instance;
    if (executable.type !== "contractExecutableWasm") throw new Error("Bad fixture");
    Object.assign(executable, { wasmHash: new xdr.Hash(Buffer.from(wasmHash, "hex")) });
    return val;
  };
  const approve = (wasmHash: string, to = payee, allowance = 5n) => {
    const client = clientWith({
      getContractData: () => Promise.resolve({ val: vaultWith(wasmHash) }),
      getAccount: () => Promise.resolve(new Account(OWNER, "7")),
      simulateTransaction: () =>
        Promise.resolve({
          _parsed: true,
          transactionData: new SorobanDataBuilder(),
          minResourceFee: "100",
          result: { auth: [], retval: xdr.ScVal.scvVoid() },
        }),
    });
    return client.prepare(OWNER, { kind: "setPayee", vault: VAULT, payee: to, allowance });
  };

  it("prepares an approval only for a vault that can pay and a real wallet", async () => {
    const [current] = TESTNET.paymentWasmHashes;
    const transaction = TransactionBuilder.fromXdr(await approve(current), TESTNET.passphrase);
    expect(transaction.signatures).toHaveLength(0);
    await expect(approve(TESTNET.vaultWasmHashes[1])).rejects.toThrow("Unsafe recipient");
    await expect(approve(current, VAULT)).rejects.toThrow("Unsafe recipient");
    await expect(approve(current, payee, -1n)).rejects.toThrow("Unsafe recipient");
  });

  it("replaces only a vault that cannot pay, at the expected address", async () => {
    const replace = (wasmHash: string, created: string) =>
      clientWith({
        getContractData: () => Promise.resolve({ val: vaultWith(wasmHash) }),
        getAccount: () => Promise.resolve(new Account(OWNER, "7")),
        simulateTransaction: () =>
          Promise.resolve({
            _parsed: true,
            transactionData: new SorobanDataBuilder(),
            minResourceFee: "100",
            result: { auth: [], retval: new Address(created).toScVal() },
          }),
      }).prepare(OWNER, { kind: "replaceVault", vault: VAULT });
    const [current, old] = TESTNET.vaultWasmHashes;
    const fresh = replacementVaultAddress(OWNER);
    expect(fresh).not.toBe(canonicalVaultAddress(OWNER));
    await expect(replace(old, fresh)).resolves.toBeTypeOf("string");
    await expect(replace(old, canonicalVaultAddress(OWNER))).rejects.toThrow("Unexpected vault");
    await expect(replace(current, fresh)).rejects.toThrow("needs no replacement");
  });

  it("reports a replacement that was never created as missing, not as an error", async () => {
    const client = clientWith({ getLedgerEntries: () => Promise.resolve({ entries: [] }) });
    await expect(client.findVault(OWNER, replacementVaultAddress(OWNER))).resolves.toBeNull();
  });
});

describe("a USDC vault", () => {
  const { aquarius, assets, operator } = TESTNET;
  const ID = usdcVaultAddress(OWNER);
  /** The fixture, as the current build at another address and with another pair. */
  const vaultAt = (id: string, pool: string, tokenIn: string, tokenOut: string) => {
    const val = xdr.LedgerEntryData.fromXdr(VAULT_ENTRY, "base64");
    if (val.type !== "contractData" || val.contractData.val.type !== "scvContractInstance")
      throw new Error("Bad fixture");
    Object.assign(val.contractData, { contract: new Address(id).toScAddress() });
    const { executable, storage } = val.contractData.val.instance;
    const wasmHash = new xdr.Hash(Buffer.from(TESTNET.paymentWasmHashes[0], "hex"));
    Object.assign(executable, { wasmHash });
    const change: Record<string, string> = { pool, token_in: tokenIn, token_out: tokenOut };
    for (const { val: value } of storage ?? []) {
      if (value.type !== "scvMap") continue;
      for (const field of value.map ?? []) {
        const next = change[String(scValToNative(field.key))];
        if (next) Object.assign(field, { val: new Address(next).toScVal() });
      }
    }
    return val;
  };
  const real = () => vaultAt(ID, aquarius.usdcPool, assets.USDC.contract, assets.XLM.contract);
  const client = (val = real(), usdc: bigint | null = 50n, created = ID) =>
    clientWith({
      getContractData: () => Promise.resolve({ val }),
      getAccount: () => Promise.resolve(new Account(OWNER, "7")),
      getLedgerEntries: () =>
        Promise.resolve({
          entries: [
            entry({
              type: "account",
              account: { balance: 100_000_000n, ext: { type: "v0" }, numSubEntries: 1 },
            }),
            ...(usdc === null
              ? []
              : [
                  entry({
                    type: "trustline",
                    trustLine: {
                      asset: USDC_LINE,
                      ext: { type: "v0" },
                      flags: 1,
                      balance: usdc,
                      limit: 500n,
                    },
                  }),
                ]),
          ],
        }),
      simulateTransaction: () =>
        Promise.resolve({
          _parsed: true,
          transactionData: new SorobanDataBuilder(),
          minResourceFee: "100",
          result: { auth: [], retval: new Address(created).toScVal() },
        }),
    });
  const rules = {
    operator,
    maxPerTrade: 3n,
    budget: 9n,
    minRate: NO_SWAPS_RATE,
    validUntil: NOW + 60,
  };

  it("has its own address", () => {
    expect(new Set([ID, canonicalVaultAddress(OWNER), replacementVaultAddress(OWNER)]).size).toBe(
      3,
    );
    expect(assetAt(OWNER, ID)).toBe("USDC");
    expect(assetAt(OWNER, VAULT)).toBe("XLM");
    expect(assetAt(Keypair.random().publicKey(), ID)).toBe("XLM");
  });

  it("is created only at that address", async () => {
    await expect(client().prepare(OWNER, { kind: "createUsdcVault" })).resolves.toBeTypeOf(
      "string",
    );
    await expect(
      client(real(), 50n, VAULT).prepare(OWNER, { kind: "createUsdcVault" }),
    ).rejects.toThrow("Unexpected vault");
  });

  it("is opened only with the expected pool and tokens", async () => {
    await expect(client().findVault(OWNER, ID)).resolves.toMatchObject({
      tokenIn: assets.USDC.contract,
    });
    for (const wrong of [
      vaultAt(ID, aquarius.pool, assets.XLM.contract, assets.AQUA.contract),
      vaultAt(ID, aquarius.pool, assets.USDC.contract, assets.XLM.contract),
    ])
      await expect(client(wrong).findVault(OWNER, ID)).rejects.toThrow("Untrusted");
    // The same contract anywhere else is not the owner's USDC vault.
    const elsewhere = vaultAt(VAULT, aquarius.usdcPool, assets.USDC.contract, assets.XLM.contract);
    await expect(client(elsewhere).findVault(OWNER, VAULT)).rejects.toThrow("Untrusted");
  });

  it("takes deposits from the USDC of the wallet", async () => {
    const deposit = (amount: bigint, usdc: bigint | null = 50n) =>
      client(real(), usdc).prepare(OWNER, { kind: "deposit", vault: ID, amount });
    await expect(deposit(50n)).resolves.toBeTypeOf("string");
    await expect(deposit(51n)).rejects.toMatchObject({ code: 10 });
    await expect(deposit(1n, null)).rejects.toMatchObject({ code: 13 });
  });

  it("refuses rules that would let the operator swap", async () => {
    const set = (minRate: bigint) =>
      client().prepare(OWNER, { kind: "setRules", vault: ID, rules: { ...rules, minRate } });
    await expect(set(NO_SWAPS_RATE)).resolves.toBeTypeOf("string");
    await expect(set(1n)).rejects.toThrow("Unsafe policy");
  });

  it("reads both tokens of a wallet and tells them apart", async () => {
    await expect(client().wallet(OWNER)).resolves.toMatchObject({ aqua: null, usdc: 50n });
  });
});
