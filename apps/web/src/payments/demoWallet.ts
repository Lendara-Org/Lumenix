import { TESTNET, verifyPayment } from "@peep/stellar";
import { StrKey, Transaction, xdr } from "@stellar/stellar-sdk";

const STORE = "wallets";

function localOnly() {
  if (typeof location === "undefined" || location.hostname !== "127.0.0.1")
    throw new Error("FORBIDDEN");
}

function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("peep-local-payment-demo", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(new Error("Demo wallet storage unavailable"));
    };
  });
}

function isPair(value: unknown): value is CryptoKeyPair {
  return (
    typeof value === "object" &&
    value !== null &&
    "privateKey" in value &&
    value.privateKey instanceof CryptoKey &&
    value.privateKey.type === "private" &&
    value.privateKey.algorithm.name === "Ed25519" &&
    !value.privateKey.extractable &&
    "publicKey" in value &&
    value.publicKey instanceof CryptoKey &&
    value.publicKey.type === "public" &&
    value.publicKey.algorithm.name === "Ed25519"
  );
}

async function roleKeys(role: string) {
  // Generate before opening a transaction. A read/write transaction serializes
  // concurrent tabs and keeps the first non-extractable key pair for this role.
  const candidate = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const db = await openStore();
  try {
    return await new Promise<CryptoKeyPair>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const read = store.get(role);
      let keys: unknown;
      read.onsuccess = () => {
        keys = read.result;
        if (keys === undefined) {
          keys = candidate;
          store.add(keys, role);
        }
      };
      tx.onabort = () => {
        reject(new Error("Cannot persist demo wallet"));
      };
      tx.oncomplete = () => {
        if (isPair(keys)) resolve(keys);
        else reject(new Error("Invalid demo wallet"));
      };
    });
  } finally {
    db.close();
  }
}

/** Isolated local identities. Clearing this origin's browser data discards the keys. */
export async function demoWallet(role: string) {
  localOnly();
  if (!["Sol", "Luna", "Nico"].includes(role)) throw new Error("INVALID");
  const keys = await roleKeys(role);
  const publicBytes = await crypto.subtle.exportKey("raw", keys.publicKey);
  const address = StrKey.encodeEd25519PublicKey(new Uint8Array(publicBytes));

  async function signature(data: Uint8Array) {
    localOnly();
    const signed = await crypto.subtle.sign("Ed25519", keys.privateKey, new Uint8Array(data));
    return btoa(String.fromCharCode(...new Uint8Array(signed)));
  }
  return {
    address,
    signMessage: async (message: string) => {
      if (!message || message.length > 2048) throw new Error("INVALID");
      const messageBytes = new TextEncoder().encode("Stellar Signed Message:\n" + message);
      return signature(new Uint8Array(await crypto.subtle.digest("SHA-256", messageBytes)));
    },
    sign: async (text: string) => {
      if (text.length > 1024) throw new Error("INVALID");
      const envelope = xdr.TransactionEnvelope.fromXdr(text, "base64");
      if (envelope.type !== "envelopeTypeTx") throw new Error("INVALID");
      const { operations, cond } = envelope.v1.tx;
      const body = operations[0]?.body;
      if (body?.type !== "payment" || cond.type !== "precondTime") throw new Error("INVALID");
      const tx = new Transaction(envelope, TESTNET.passphrase);
      const op = tx.operations[0];
      const expires = Number(cond.timeBounds.maxTime);
      const now = Math.floor(Date.now() / 1000);
      if (op?.type !== "payment" || expires <= now || expires > now + 300)
        throw new Error("INVALID");
      verifyPayment(
        text,
        { source: address, destination: op.destination, amount: body.paymentOp.amount, expires },
        false,
      );
      tx.addSignature(address, await signature(tx.hash()));
      return tx.toXdr();
    },
  };
}
