import { Account, Keypair, rpc, StrKey, Transaction, xdr } from "@stellar/stellar-sdk";
import { build } from "./reader.ts";
import { TESTNET } from "./testnet.ts";
import { toHex } from "./vault.ts";

export interface PaymentTerms {
  source: string;
  destination: string;
  /** Native XLM in stroops. */
  amount: bigint;
  /** Last valid ledger close time in Unix seconds. */
  expires: number;
}

type Status = "confirmed" | "failed" | "unknown";

export interface PaymentNetwork {
  checkWallet(address: string): Promise<void>;
  prepare(terms: PaymentTerms): Promise<string>;
  send(signedXdr: string): Promise<void>;
  status(hash: string, terms: PaymentTerms, from: number): Promise<Status>;
}

const MAX_I64 = (1n << 63n) - 1n;
const SIGNING_SECONDS = 300;
const BASE_RESERVE = 5_000_000n;
// Preserve the same emergency fee margin as the owner's swap dashboard.
const EMERGENCY_RESERVE = 10_000_000n;

/** Sequence is the source's current ledger value. The builder increments it once. */
export function buildPayment(terms: PaymentTerms, sequence: string): string {
  const { source, destination, amount, expires } = terms;
  if (
    !StrKey.isValidEd25519PublicKey(source) ||
    !StrKey.isValidEd25519PublicKey(destination) ||
    source === destination ||
    typeof amount !== "bigint" ||
    amount <= 0n ||
    amount > MAX_I64 ||
    !Number.isSafeInteger(expires) ||
    expires <= 0 ||
    !/^(0|[1-9]\d{0,18})$/.test(sequence) ||
    BigInt(sequence) >= MAX_I64
  )
    throw new Error("Invalid payment terms or sequence");
  const operation = new xdr.Operation({
    sourceAccount: null,
    body: xdr.OperationBody.payment(
      new xdr.PaymentOp({
        asset: xdr.Asset.assetTypeNative(),
        destination: Keypair.fromPublicKey(destination).xdrMuxedAccount(),
        amount,
      }),
    ),
  });
  return build(new Account(source, sequence), operation, expires).toXdr();
}

function envelope(text: string) {
  if (text.length > 1024) throw new Error("Oversized payment");
  const env = xdr.TransactionEnvelope.fromXdr(text, "base64");
  if (env.type !== "envelopeTypeTx" || env.toXdr("base64") !== text) {
    throw new Error("Expected canonical Stellar V1 envelope");
  }
  return env;
}

/** Also compare this hash to the saved draft to lock the precise sequence across signing. */
export function verifyPayment(text: string, terms: PaymentTerms, signed: boolean): string {
  const env = envelope(text);
  const { tx, signatures } = env.v1;
  // Compare the whole body. This also excludes extra preconditions, memos, fees,
  // secondary sources, non-native assets, Soroban extensions and extra operations.
  const expected = buildPayment(terms, (tx.seqNum - 1n).toString());
  const unsigned = xdr.TransactionEnvelope.envelopeTypeTx(
    new xdr.TransactionV1Envelope({ tx, signatures: [] }),
  );
  if (unsigned.toXdr("base64") !== expected || signatures.length !== (signed ? 1 : 0)) {
    throw new Error("Unexpected payment envelope");
  }
  const hash = new Transaction(env, TESTNET.passphrase).hash();
  const signature = signatures[0];
  if (signature) {
    const key = Keypair.fromPublicKey(terms.source);
    if (
      toHex(key.signatureHint()) !== toHex(signature.hint.value) ||
      !key.verify(hash, signature.signature)
    ) {
      throw new Error("Invalid payment signature");
    }
  }
  return toHex(hash);
}

type PaymentRpc = Pick<
  rpc.Server,
  "getNetwork" | "getLedgerEntries" | "sendTransaction" | "getTransaction"
>;

// RPC returns decimal strings even though the SDK declares numbers.
function closeTime(value: unknown): number {
  if (typeof value === "number") return value;
  return typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : NaN;
}

export class StellarPayments implements PaymentNetwork {
  readonly #server: PaymentRpc;
  readonly #now: () => number;

  constructor(server: PaymentRpc, now = () => Math.floor(Date.now() / 1000)) {
    this.#server = server;
    this.#now = now;
  }

  async #testnet() {
    if ((await this.#server.getNetwork()).passphrase !== TESTNET.passphrase) {
      throw new Error("Stellar Testnet required");
    }
  }

  async #wallet(address: string) {
    const accountId = Keypair.fromPublicKey(address).xdrAccountId();
    const { entries } = await this.#server.getLedgerEntries(
      xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })),
    );
    const val = entries[0]?.val;
    if (
      val?.type !== "account" ||
      val.account.accountId.toXdr("base64") !== accountId.toXdr("base64")
    ) {
      throw new Error("Active Stellar account required");
    }
    const { signers, thresholds } = val.account;
    const [master = 0, ...levels] = thresholds.value;
    if (signers.length || !master || levels.some((level) => level > master)) {
      throw new Error("Only single-key wallets are supported");
    }
    return val.account;
  }

  async checkWallet(address: string) {
    await this.#testnet();
    await this.#wallet(address);
  }

  async prepare(terms: PaymentTerms): Promise<string> {
    await this.#testnet();
    const [account] = await Promise.all([
      this.#wallet(terms.source),
      this.#wallet(terms.destination),
    ]);
    const now = this.#now();
    if (terms.expires <= now || terms.expires > now + SIGNING_SECONDS)
      throw new Error("Invalid signing window");
    const draft = buildPayment(terms, account.seqNum.toString());
    const fee = BigInt(new Transaction(draft, TESTNET.passphrase).fee);
    const v1 = account.ext.type === "v1" ? account.ext.v1 : null;
    const v2 = v1?.ext.type === "v2" ? v1.ext.v2 : null;
    const units = 2 + account.numSubEntries + (v2?.numSponsoring ?? 0) - (v2?.numSponsored ?? 0);
    const locked = BASE_RESERVE * BigInt(units) + (v1?.liabilities.selling ?? 0n);
    if (account.balance < terms.amount + locked + fee + EMERGENCY_RESERVE)
      throw new Error("Insufficient spendable XLM");
    return draft;
  }

  async send(signedXdr: string): Promise<void> {
    const env = envelope(signedXdr);
    const { operations, cond } = env.v1.tx;
    const body = operations[0]?.body;
    if (body?.type !== "payment" || cond.type !== "precondTime")
      throw new Error("Expected timed payment");
    const tx = new Transaction(env, TESTNET.passphrase);
    const op = tx.operations[0];
    if (op?.type !== "payment") throw new Error("Expected payment");
    const terms = {
      source: tx.source,
      destination: op.destination,
      amount: body.paymentOp.amount,
      expires: Number(cond.timeBounds.maxTime),
    };
    const hash = verifyPayment(signedXdr, terms, true);
    const current = await this.prepare(terms);
    if (hash !== verifyPayment(current, terms, false)) throw new Error("Stale payment sequence");
    const result = await this.#server.sendTransaction(tx);
    if (result.hash !== hash || (result.status !== "PENDING" && result.status !== "DUPLICATE")) {
      throw new Error("Reconcile payment by hash");
    }
  }

  async status(hash: string, terms: PaymentTerms, from: number): Promise<Status> {
    try {
      if (!/^[0-9a-f]{64}$/.test(hash)) return "unknown";
      await this.#testnet();
      const receipt = await this.#server.getTransaction(hash);
      if (receipt.txHash !== hash) return "unknown";
      if (receipt.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
        const oldest = closeTime(receipt.oldestLedgerCloseTime);
        const latest = closeTime(receipt.latestLedgerCloseTime);
        return [oldest, latest, from, terms.expires].every(Number.isSafeInteger) &&
          oldest > 0 &&
          oldest <= from &&
          from <= terms.expires &&
          terms.expires < latest
          ? "failed"
          : "unknown";
      }
      if (verifyPayment(receipt.envelopeXdr.toXdr("base64"), terms, true) !== hash)
        return "unknown";
      const result = receipt.resultXdr.result;
      if (receipt.status === rpc.Api.GetTransactionStatus.FAILED && result.type === "txFailed")
        return "failed";
      if (receipt.status !== rpc.Api.GetTransactionStatus.SUCCESS || result.type !== "txSuccess")
        return "unknown";
      const op = result.results[0];
      return result.results.length === 1 &&
        op?.type === "opInner" &&
        op.tr.type === "payment" &&
        op.tr.paymentResult.type === "paymentSuccess"
        ? "confirmed"
        : "unknown";
    } catch {
      return "unknown";
    }
  }
}
