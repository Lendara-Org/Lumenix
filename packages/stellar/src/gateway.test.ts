import {
  Account,
  Address,
  StrKey,
  Keypair,
  nativeToScVal,
  rpc,
  scValToNative,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { ContractRefusal, StellarGateway, TESTNET } from "./index.ts";
import { VAULT_ENTRY } from "./vault.fixture.ts";

const VAULT = "CB56FQCU33VMPVA63XPLHBIRNASLP236NTYT4ZEOO4IPBYG6BVJ5TH74";
const keypair = Keypair.random();

/** Only what each test uses is faked; anything else fails as undefined. */
function gatewayWith(fake: object): StellarGateway {
  return new StellarGateway(keypair.secret(), fake as rpc.Server);
}

function simulated(value: xdr.ScVal) {
  return {
    _parsed: true,
    transactionData: new SorobanDataBuilder(),
    minResourceFee: "100",
    result: { auth: [], retval: value },
  };
}

describe("StellarGateway", () => {
  it("decodes a vault read from testnet", async () => {
    const val = xdr.LedgerEntryData.fromXdr(VAULT_ENTRY, "base64");
    const vault = await gatewayWith({ getContractData: () => Promise.resolve({ val }) }).readVault(
      VAULT,
    );

    expect(TESTNET.vaultWasmHashes).toContain(vault.wasmHash);
    expect(vault).toMatchObject({
      owner: "GACW2RDYWIRVCQE5EOXR7FEZANCYXGJR4PFQBKQOR7DWPQRRLQKPVSZD",
      pool: TESTNET.aquarius.pool,
      tokenIn: TESTNET.assets.XLM.contract,
      tokenOut: TESTNET.assets.AQUA.contract,
      generation: 2,
      nextNonce: 1n,
      policy: {
        operator: "GAQE5GR43AK5FYJFCEPBZRTWDFHAYYJDMVW62F4OK5ACSNJJPTIYRFQA",
        enabled: false,
        maxPerTrade: 30_000_000n,
        remainingBudget: 30_000_000n,
        minRateNum: 400n,
        minRateDen: 1n,
        validUntil: 1_798_403_234n,
      },
    });
  });

  it("reads a quote", async () => {
    const simulateTransaction = () =>
      Promise.resolve(simulated(nativeToScVal(9_062_120_822n, { type: "u128" })));
    await expect(gatewayWith({ simulateTransaction }).quote(20_000_000n)).resolves.toBe(
      9_062_120_822n,
    );
  });

  it("reports the number of a contract refusal", async () => {
    const simulateTransaction = () =>
      Promise.resolve({ error: "HostError: Error(Contract, #9010)\n\nEvent log" });
    await expect(gatewayWith({ simulateTransaction }).quote(1n)).rejects.toEqual(
      new ContractRefusal(9010),
    );
  });

  it("does not take other simulation errors for a contract refusal", async () => {
    const simulateTransaction = () =>
      Promise.resolve({ error: "HostError: Error(Auth, InvalidAction)\nError(Contract, #13)" });
    await expect(gatewayWith({ simulateTransaction }).quote(1n)).rejects.toThrow(
      "Simulation failed: HostError: Error(Auth, InvalidAction)",
    );
  });

  it("signs a swap that expires, without sending it", async () => {
    const sendTransaction = vi.fn();
    const gateway = gatewayWith({
      sendTransaction,
      getAccount: () => Promise.resolve(new Account(keypair.publicKey(), "7")),
      simulateTransaction: () => Promise.resolve(simulated(xdr.ScVal.scvVoid())),
    });
    const sign = await gateway.prepareSwap({
      vault: VAULT,
      amountIn: 20_000_000n,
      minOut: 8_800_000_000n,
      generation: 1,
      nonce: 0n,
      expiresAt: 1_800_000_000,
    });

    const signed = sign();
    const transaction = TransactionBuilder.fromXdr(signed.xdr, TESTNET.passphrase);
    expect(Buffer.from(transaction.hash()).toString("hex")).toBe(signed.hash);
    expect(transaction.signatures).toHaveLength(1);
    expect(transaction).toMatchObject({
      source: keypair.publicKey(),
      sequence: "8",
      timeBounds: { maxTime: "1800000000" },
    });
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("reports what the network knows about a transaction", async () => {
    const { SUCCESS, FAILED, NOT_FOUND } = rpc.Api.GetTransactionStatus;
    const expected = {
      vault: VAULT,
      owner: TESTNET.legacy.owner,
      generation: 1,
      nonce: 0n,
      amountIn: 2n,
      payee: null,
    };
    const tx = new TransactionBuilder(new Account(keypair.publicKey(), "1"), {
      fee: "100",
      networkPassphrase: TESTNET.passphrase,
    })
      .setTimeout(60)
      .build();
    const hash = Buffer.from(tx.hash()).toString("hex");
    const find = (response: object) =>
      gatewayWith({ getTransaction: () => Promise.resolve(response) }).findTransaction(
        hash,
        expected,
      );
    const event = {
      contractId: { value: StrKey.decodeContract(VAULT) },
      body: {
        v0: {
          topics: [xdr.ScVal.scvSymbol("swapped"), nativeToScVal(expected.owner)],
          data: nativeToScVal({
            amount_in: 2n,
            amount_out: 42n,
            generation: xdr.ScVal.scvU32(1),
            nonce: 0n,
          }),
        },
      },
    };
    const common = {
      ledger: 5,
      txHash: hash,
      envelopeXdr: tx.toEnvelope(),
      resultXdr: { feeCharged: 116n },
      events: { contractEventsXdr: [[event]] },
    };
    const good = { ...common, status: SUCCESS, returnValue: nativeToScVal(42n, { type: "i128" }) };
    await expect(find(good)).resolves.toEqual({
      status: "confirmed",
      ledger: 5,
      fee: 116n,
      amountOut: 42n,
    });
    await expect(find({ ...good, txHash: "other" })).rejects.toThrow(/Mismatched/);
    await expect(find({ ...good, events: { contractEventsXdr: [] } })).resolves.toMatchObject({
      amountOut: null,
    });
    await expect(find({ ...common, status: SUCCESS })).resolves.toMatchObject({ amountOut: null });
    await expect(find({ ...common, status: FAILED })).resolves.toEqual({
      status: "failed",
      ledger: 5,
      fee: 116n,
    });
    await expect(
      find({ ...common, status: SUCCESS, returnValue: nativeToScVal(42n, { type: "i128" }) }),
    ).resolves.toEqual({ status: "confirmed", ledger: 5, fee: 116n, amountOut: 42n });
    await expect(find({ ...common, status: SUCCESS })).resolves.toMatchObject({ amountOut: null });
    await expect(find({ ...common, status: FAILED })).resolves.toEqual({
      status: "failed",
      ledger: 5,
      fee: 116n,
    });
    await expect(
      find({ status: NOT_FOUND, oldestLedgerCloseTime: "10", latestLedgerCloseTime: "20" }),
    ).resolves.toEqual({ status: "missing", oldestTime: 10, latestTime: 20 });
  });
});

describe("payments", () => {
  const payee = Keypair.random().publicKey();
  const owner = TESTNET.legacy.owner;

  it("reads the approved recipients of a vault", async () => {
    const val = xdr.LedgerEntryData.fromXdr(VAULT_ENTRY, "base64");
    const read = () =>
      gatewayWith({ getContractData: () => Promise.resolve({ val }) }).readVault(VAULT);
    expect((await read()).payees).toEqual({});
    if (val.type !== "contractData" || val.contractData.val.type !== "scvContractInstance")
      throw new Error("Bad fixture");
    val.contractData.val.instance.storage?.push(
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Payees")]),
        val: xdr.ScVal.scvMap([
          new xdr.ScMapEntry({
            key: new Address(payee).toScVal(),
            val: nativeToScVal(7n, { type: "i128" }),
          }),
        ]),
      }),
    );
    expect((await read()).payees).toEqual({ [payee]: 7n });
  });

  it("signs a call to pay with the recipient first", async () => {
    const gateway = gatewayWith({
      getAccount: () => Promise.resolve(new Account(keypair.publicKey(), "7")),
      simulateTransaction: () => Promise.resolve(simulated(xdr.ScVal.scvVoid())),
    });
    const request = {
      vault: VAULT,
      amountIn: 5n,
      generation: 1,
      nonce: 2n,
      expiresAt: 1_800_000_000,
    };
    const signed = (await gateway.preparePayment({ ...request, payee }))();
    const transaction = TransactionBuilder.fromXdr(signed.xdr, TESTNET.passphrase);
    const [operation] = transaction.operations;
    if (operation?.type !== "invokeHostFunction") throw new Error("Expected a contract call");
    const { func } = operation;
    if (func.type !== "hostFunctionTypeInvokeContract") throw new Error("Expected a contract call");
    expect(String(func.invokeContract.functionName)).toBe("pay");
    expect(func.invokeContract.args.map((arg): unknown => scValToNative(arg))).toEqual([
      payee,
      5n,
      1,
      2n,
      1_800_000_000n,
    ]);
  });

  it("confirms a payment only with the vault's own event for that recipient", async () => {
    const tx = new TransactionBuilder(new Account(keypair.publicKey(), "1"), {
      fee: "100",
      networkPassphrase: TESTNET.passphrase,
    })
      .setTimeout(60)
      .build();
    const hash = Buffer.from(tx.hash()).toString("hex");
    const expected = { vault: VAULT, owner, payee, generation: 1, nonce: 0n, amountIn: 2n };
    const find = async (change: {
      to?: string;
      name?: string;
      amount?: bigint;
      vault?: string;
    }) => {
      const event = {
        contractId: { value: StrKey.decodeContract(change.vault ?? VAULT) },
        body: {
          v0: {
            topics: [
              xdr.ScVal.scvSymbol(change.name ?? "paid"),
              nativeToScVal(owner),
              nativeToScVal(change.to ?? payee),
            ],
            data: nativeToScVal({
              amount: change.amount ?? 2n,
              generation: xdr.ScVal.scvU32(1),
              nonce: 0n,
            }),
          },
        },
      };
      const found = await gatewayWith({
        getTransaction: () =>
          Promise.resolve({
            status: rpc.Api.GetTransactionStatus.SUCCESS,
            ledger: 5,
            txHash: hash,
            envelopeXdr: tx.toEnvelope(),
            resultXdr: { feeCharged: 1n },
            returnValue: xdr.ScVal.scvVoid(),
            events: { contractEventsXdr: [[event]] },
          }),
      }).findTransaction(hash, expected);
      return found.status === "confirmed" ? found.amountOut : undefined;
    };
    expect(await find({})).toBe(2n);
    for (const change of [
      { to: owner },
      { name: "swapped" },
      { amount: 1n },
      { vault: TESTNET.assets.XLM.contract },
    ])
      expect(await find(change)).toBeNull();
  });
});
