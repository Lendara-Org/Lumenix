import {
  Account,
  Asset,
  Keypair,
  Memo,
  Networks,
  Operation,
  rpc,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  buildPayment,
  StellarPayments,
  TESTNET,
  verifyPayment,
  type PaymentTerms,
} from "./index.ts";

const sender = Keypair.random();
const recipient = Keypair.random();
const NOW = 1_800_000_000;
const terms: PaymentTerms = {
  source: sender.publicKey(),
  destination: recipient.publicKey(),
  amount: 10_000_001n,
  expires: NOW + 120,
};
const draft = buildPayment(terms, "42");

function sign(text: string, key = sender, network: string = TESTNET.passphrase) {
  const tx = new Transaction(text, network);
  tx.sign(key);
  return tx.toXdr();
}

const signed = sign(draft);
const hash = verifyPayment(draft, terms, false);

describe("one native Stellar payment", () => {
  it("round-trips an exact amount, fee, sequence, deadline and signature", () => {
    const tx = new Transaction(signed, TESTNET.passphrase);
    expect(tx).toMatchObject({
      source: terms.source,
      sequence: "43",
      fee: "10000",
      memo: { type: "none" },
      timeBounds: { minTime: "0", maxTime: String(terms.expires) },
      operations: [
        {
          type: "payment",
          destination: terms.destination,
          amount: "1.0000001",
          asset: Asset.native(),
        },
      ],
    });
    expect(verifyPayment(signed, terms, true)).toBe(hash);
    expect(hash).toBe(Buffer.from(tx.hash()).toString("hex"));
    expect(verifyPayment(buildPayment(terms, "43"), terms, false)).not.toBe(hash);
  });

  it("preserves signed int64 units above the JS safe integer range", () => {
    const large = { ...terms, amount: (1n << 63n) - 1n };
    const xdr = buildPayment(large, "9007199254740993");
    expect(new Transaction(xdr, TESTNET.passphrase)).toMatchObject({
      sequence: "9007199254740994",
      operations: [{ amount: "922337203685.4775807" }],
    });
    expect(verifyPayment(sign(xdr), large, true)).toBe(verifyPayment(xdr, large, false));
  });

  it.each([
    { source: "invalid" },
    { destination: TESTNET.assets.XLM.contract },
    { destination: terms.source },
    { amount: 0n },
    { amount: -1n },
    { amount: 1n << 63n },
    { expires: 0 },
    { expires: 1.1 },
  ])("rejects invalid terms %#", (change) => {
    expect(() => buildPayment({ ...terms, ...change }, "42")).toThrow();
  });

  it.each(["-1", "01", "1.1", "9223372036854775807"])("rejects sequence %s", (sequence) => {
    expect(() => buildPayment(terms, sequence)).toThrow();
  });

  it("rejects changes in either party, amount or deadline", () => {
    for (const change of [
      { source: TESTNET.legacy.owner },
      { destination: TESTNET.legacy.owner },
      { amount: 1n },
      { expires: terms.expires + 1 },
    ]) {
      expect(() => verifyPayment(draft, { ...terms, ...change }, false)).toThrow();
    }
  });

  it("rejects signatures from another identity or network, extra signatures and noncanonical text", () => {
    for (const text of [
      draft,
      sign(draft, recipient),
      sign(signed),
      sign(draft, sender, Networks.PUBLIC),
      signed + " ",
      "A".repeat(1025),
    ]) {
      expect(() => verifyPayment(text, terms, true)).toThrow();
    }
    expect(() => verifyPayment(signed, terms, false)).toThrow();
  });

  it("compares the entire envelope, even when signed by the expected sender", () => {
    const payment = { amount: "1.0000001", destination: terms.destination, asset: Asset.native() };
    const op = Operation.payment(payment);
    const builder = (fee = "10000") =>
      new TransactionBuilder(new Account(terms.source, "42"), {
        fee,
        networkPassphrase: TESTNET.passphrase,
        timebounds: { minTime: 0, maxTime: terms.expires },
      });
    for (const transaction of [
      builder("9999").addOperation(op),
      builder("5000").addOperation(op).addOperation(op),
      builder().addMemo(Memo.text("private")).addOperation(op),
      builder().addOperation(Operation.payment({ ...payment, source: terms.source })),
      builder().addOperation(
        Operation.payment({ ...payment, asset: new Asset("XLM", TESTNET.assets.AQUA.issuer) }),
      ),
      builder().addOperation(Operation.bumpSequence({ bumpTo: "82" })),
    ]) {
      expect(() => verifyPayment(sign(transaction.build().toXdr()), terms, true)).toThrow();
    }
    const feeBump = TransactionBuilder.buildFeeBumpTransaction(
      terms.destination,
      "20000",
      new Transaction(signed, TESTNET.passphrase),
      TESTNET.passphrase,
    );
    expect(() => verifyPayment(feeBump.toXdr(), terms, true)).toThrow();
  });
});

function wallet(owner: Keypair, changes: object = {}) {
  return {
    val: {
      type: "account",
      account: {
        accountId: owner.xdrAccountId(),
        thresholds: new xdr.Thresholds(Uint8Array.of(1, 0, 0, 0)),
        signers: [],
        balance: 100_000_000n,
        numSubEntries: 0,
        seqNum: 42n,
        ext: { type: "v0" },
        ...changes,
      },
    },
  };
}

const { SUCCESS, FAILED, NOT_FOUND } = rpc.Api.GetTransactionStatus;
const success = xdr.OperationResult.opInner(
  xdr.OperationResultTr.payment(xdr.PaymentResult.paymentSuccess()),
);
const failed = xdr.OperationResult.opInner(
  xdr.OperationResultTr.payment(xdr.PaymentResult.paymentNoDestination()),
);
const receipt = {
  txHash: hash,
  status: SUCCESS,
  envelopeXdr: new Transaction(signed, TESTNET.passphrase).toEnvelope(),
  resultXdr: { result: xdr.TransactionResultResult.txSuccess([success]) },
};

/** RPC responses are local fixtures. No Stellar RPC client is started. */
function fake(
  options: {
    source?: object;
    destination?: object;
    response?: object;
    passphrase?: string;
    sent?: object;
  } = {},
) {
  const sendTransaction = vi.fn(() => Promise.resolve(options.sent ?? { status: "PENDING", hash }));
  const getTransaction = vi.fn(() => Promise.resolve(options.response ?? receipt));
  const server = {
    getNetwork: () => Promise.resolve({ passphrase: options.passphrase ?? TESTNET.passphrase }),
    getLedgerEntries: (key: ReturnType<typeof xdr.LedgerKey.account>) =>
      Promise.resolve({
        entries: [
          key.account.accountId.toXdr("base64") === sender.xdrAccountId().toXdr("base64")
            ? (options.source ?? wallet(sender))
            : (options.destination ?? wallet(recipient)),
        ],
      }),
    sendTransaction,
    getTransaction,
  };
  return {
    client: new StellarPayments(server as unknown as rpc.Server, () => NOW),
    sendTransaction,
    getTransaction,
  };
}

describe("StellarPayments", () => {
  it("prepares without sending, submits once and reconciles by hash", async () => {
    const { client, sendTransaction, getTransaction } = fake();
    await expect(client.checkWallet(terms.destination)).resolves.toBeUndefined();
    await expect(client.prepare(terms)).resolves.toBe(draft);
    expect(sendTransaction).not.toHaveBeenCalled();
    await client.send(signed);
    expect(sendTransaction).toHaveBeenCalledOnce();
    expect(getTransaction).not.toHaveBeenCalled();
    await expect(client.status(hash, terms, NOW)).resolves.toBe("confirmed");
    expect(getTransaction).toHaveBeenCalledWith(hash);
    expect(sendTransaction).toHaveBeenCalledOnce();
  });

  it("refuses a non-Testnet RPC, even during receipt lookup", async () => {
    const { client, sendTransaction, getTransaction } = fake({ passphrase: Networks.PUBLIC });
    await expect(client.checkWallet(terms.source)).rejects.toThrow("Testnet");
    await expect(client.prepare(terms)).rejects.toThrow("Testnet");
    await expect(client.send(signed)).rejects.toThrow("Testnet");
    await expect(client.status(hash, terms, NOW)).resolves.toBe("unknown");
    expect(sendTransaction).not.toHaveBeenCalled();
    expect(getTransaction).not.toHaveBeenCalled();
  });

  it("checks both accounts again immediately before submission", async () => {
    for (const key of ["source", "destination"]) {
      const owner = key === "source" ? sender : recipient;
      for (const entry of [
        {},
        wallet(key === "source" ? recipient : sender),
        wallet(owner, { signers: [{}] }),
        wallet(owner, { thresholds: new xdr.Thresholds(Uint8Array.of(0, 0, 0, 0)) }),
        wallet(owner, { thresholds: new xdr.Thresholds(Uint8Array.of(1, 0, 2, 2)) }),
      ]) {
        const { client, sendTransaction } = fake({ [key]: entry });
        await expect(client.prepare(terms)).rejects.toThrow();
        await expect(client.send(signed)).rejects.toThrow();
        expect(sendTransaction).not.toHaveBeenCalled();
      }
    }
  });

  it("accounts for reserves, sponsorship, selling liabilities and emergency margin", async () => {
    const balance = 20_000_000n + 6n + 10_000_000n + terms.amount + 10_000n;
    const source = (balance: bigint) =>
      wallet(sender, {
        balance,
        numSubEntries: 1,
        ext: {
          type: "v1",
          v1: {
            liabilities: { selling: 6n },
            ext: { type: "v2", v2: { numSponsoring: 2, numSponsored: 1 } },
          },
        },
      });
    await expect(fake({ source: source(balance) }).client.prepare(terms)).resolves.toBe(draft);
    await expect(fake({ source: source(balance - 1n) }).client.prepare(terms)).rejects.toThrow(
      "Insufficient",
    );
  });

  it("blocks expired, overly long, unsigned and stale envelopes", async () => {
    const { client, sendTransaction } = fake();
    for (const expires of [NOW, NOW + 301]) {
      await expect(client.send(sign(buildPayment({ ...terms, expires }, "42")))).rejects.toThrow(
        "window",
      );
    }
    await expect(client.send(draft)).rejects.toThrow();
    await expect(client.send(sign(buildPayment(terms, "43")))).rejects.toThrow("sequence");
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("never resubmits after an ambiguous reply", async () => {
    for (const sent of [
      { status: "PENDING", hash: "another" },
      { status: "ERROR", hash },
      { status: "TRY_AGAIN_LATER", hash },
    ]) {
      const { client, sendTransaction } = fake({ sent });
      await expect(client.send(signed)).rejects.toThrow("Reconcile");
      expect(sendTransaction).toHaveBeenCalledOnce();
    }
  });

  it("requires compatible result, signature, terms and hash", async () => {
    const failedResult = { result: xdr.TransactionResultResult.txFailed([failed]) };
    const status = (change: object) =>
      fake({ response: { ...receipt, ...change } }).client.status(hash, terms, NOW);
    await expect(status({ status: FAILED, resultXdr: failedResult })).resolves.toBe("failed");
    for (const change of [
      { status: FAILED },
      { txHash: "wrong" },
      { resultXdr: failedResult },
      { resultXdr: { result: xdr.TransactionResultResult.txSuccess([failed]) } },
      { resultXdr: { result: xdr.TransactionResultResult.txSuccess([success, success]) } },
      { envelopeXdr: new Transaction(draft, TESTNET.passphrase).toEnvelope() },
      {
        envelopeXdr: new Transaction(
          sign(buildPayment(terms, "44")),
          TESTNET.passphrase,
        ).toEnvelope(),
      },
    ])
      await expect(status(change)).resolves.toBe("unknown");
    const { client, getTransaction } = fake();
    await expect(client.status(hash, { ...terms, amount: 1n }, NOW)).resolves.toBe("unknown");
    getTransaction.mockRejectedValueOnce(new Error("offline"));
    await expect(client.status(hash, terms, NOW)).resolves.toBe("unknown");
  });

  it("requires complete history and a closed deadline for a missing transaction", async () => {
    const missing = (oldestLedgerCloseTime: unknown, latestLedgerCloseTime: unknown) =>
      fake({
        response: { txHash: hash, status: NOT_FOUND, oldestLedgerCloseTime, latestLedgerCloseTime },
      }).client.status(hash, terms, NOW);
    await expect(missing(String(NOW), String(terms.expires + 1))).resolves.toBe("failed");
    await expect(missing(NOW, terms.expires)).resolves.toBe("unknown");
    await expect(missing(NOW + 1, terms.expires + 1)).resolves.toBe("unknown");
    await expect(missing(null, terms.expires + 1)).resolves.toBe("unknown");
    await expect(missing(NOW, NaN)).resolves.toBe("unknown");
  });
});
