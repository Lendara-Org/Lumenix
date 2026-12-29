import type { DatabaseSync } from "node:sqlite";
import {
  buildPayment,
  verifyPayment,
  TESTNET,
  type PaymentNetwork,
  type PaymentTerms,
} from "@peep/stellar";
import { Transaction, xdr } from "@stellar/stellar-sdk";
import { z } from "zod";
import type { DemoAccess } from "./routes.ts";
import type { PaymentDirectory } from "./identity.ts";

const profiles = new Map([
  ["Sol", { id: "303", handle: "sol_demo" }],
  ["Luna", { id: "101", handle: "luna_demo" }],
  ["Nico", { id: "202", handle: "nico_demo" }],
]);
export const demoIds = new Map([...profiles.values()].map(({ handle, id }) => [handle, id]));
const account = z.object({ role: z.string(), balance: z.string(), sequence: z.string() });
const fee = 10_000n;

/** Isolated durable test ledger. Only public keys and verified receipts are retained. */
export class Simulator implements DemoAccess, PaymentNetwork, PaymentDirectory {
  readonly oauth = null;
  readonly #db: DatabaseSync;
  readonly #now: () => number;
  constructor(db: DatabaseSync, now: () => number) {
    this.#db = db;
    this.#now = now;
    db.exec(`
    CREATE TABLE IF NOT EXISTS demo_wallets(wallet TEXT PRIMARY KEY,role TEXT UNIQUE NOT NULL,balance TEXT NOT NULL,sequence TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS demo_receipts(hash TEXT PRIMARY KEY,source TEXT NOT NULL,destination TEXT NOT NULL,amount TEXT NOT NULL,expires INTEGER NOT NULL) STRICT;
   `);
  }
  register(wallet: string, role: string) {
    if (!profiles.has(role)) throw new Error("NOT_ALLOWED");
    const first = this.#db
      .prepare("INSERT OR IGNORE INTO demo_wallets VALUES(?,?,?,'1')")
      .run(wallet, role, role === "Sol" ? "200000000" : "0").changes;
    if (this.#account(wallet).role !== role) throw new Error("CONFLICT");
    return Boolean(first);
  }
  #account(wallet: string) {
    const row = this.#db.prepare("SELECT * FROM demo_wallets WHERE wallet=?").get(wallet);
    if (!row) throw new Error("FORBIDDEN");
    return account.parse(row);
  }
  balance(wallet: string) {
    return this.#account(wallet).balance;
  }
  identity(wallet: string) {
    const user = profiles.get(this.#account(wallet).role);
    if (!user) throw new Error("FORBIDDEN");
    return user;
  }
  lookup(handle: string) {
    const id = demoIds.get(handle);
    if (!id) return Promise.reject(new Error("NOT_ALLOWED"));
    return Promise.resolve({ id, handle });
  }
  checkWallet(wallet: string) {
    this.#account(wallet);
    return Promise.resolve();
  }
  #draft(terms: PaymentTerms) {
    const row = this.#account(terms.source);
    this.#account(terms.destination);
    if (BigInt(row.balance) < terms.amount + fee) throw new Error("INSUFFICIENT_FUNDS");
    if (terms.expires <= this.#now()) throw new Error("EXPIRED");
    return buildPayment(terms, row.sequence);
  }
  prepare(terms: PaymentTerms) {
    return Promise.resolve(this.#draft(terms));
  }
  send(signed: string) {
    const envelope = xdr.TransactionEnvelope.fromXdr(signed, "base64");
    if (envelope.type !== "envelopeTypeTx") throw new Error("SIGNATURE");
    const tx = new Transaction(envelope, TESTNET.passphrase);
    const op = tx.operations[0],
      body = envelope.v1.tx.operations[0]?.body,
      cond = envelope.v1.tx.cond;
    if (body?.type !== "payment" || op?.type !== "payment" || cond.type !== "precondTime")
      throw new Error("INVALID");
    const terms = {
      source: tx.source,
      destination: op.destination,
      amount: body.paymentOp.amount,
      expires: Number(cond.timeBounds.maxTime),
    };
    const hash = verifyPayment(signed, terms, true);
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      if (verifyPayment(this.#draft(terms), terms, false) !== hash) throw new Error("STALE");
      const source = this.#account(terms.source);
      const credited = BigInt(this.balance(terms.destination)) + terms.amount;
      this.#db
        .prepare("INSERT INTO demo_receipts VALUES(?,?,?,?,?)")
        .run(hash, terms.source, terms.destination, String(terms.amount), terms.expires);
      this.#db
        .prepare("UPDATE demo_wallets SET balance=?,sequence=? WHERE wallet=?")
        .run(
          String(BigInt(source.balance) - terms.amount - fee),
          String(BigInt(source.sequence) + 1n),
          terms.source,
        );
      this.#db
        .prepare("UPDATE demo_wallets SET balance=? WHERE wallet=?")
        .run(String(credited), terms.destination);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    return Promise.resolve();
  }
  status(hash: string, terms: PaymentTerms): ReturnType<PaymentNetwork["status"]> {
    const row = this.#db.prepare("SELECT * FROM demo_receipts WHERE hash=?").get(hash);
    if (!row) return Promise.resolve(this.#now() > terms.expires ? "failed" : "unknown");
    return Promise.resolve(
      row.source === terms.source &&
        row.destination === terms.destination &&
        row.amount === String(terms.amount) &&
        row.expires === terms.expires
        ? "confirmed"
        : "unknown",
    );
  }
}
