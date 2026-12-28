import { DatabaseSync } from "node:sqlite";
import { TESTNET } from "@peep/stellar";
import type { rpc } from "@stellar/stellar-sdk";

// A separate SQLite transaction is released by the OS on process death.
export function reserveOperator(path: string) {
  const lock = new DatabaseSync(path);
  try {
    lock.exec("BEGIN EXCLUSIVE");
    return lock;
  } catch {
    lock.close();
    throw new Error("Another process owns this operator");
  }
}
export async function requireTestnet(server: Pick<rpc.Server, "getNetwork">) {
  if ((await server.getNetwork()).passphrase !== TESTNET.passphrase)
    throw new Error("Unexpected Stellar network");
}
