import { formatAmount } from "@peep/shared";
import { ContractRefusal, UnconfirmedTransaction } from "@peep/stellar";
import { WalletProblem } from "./wallet.ts";

/** XLM and AQUA both have 7. */
export const DECIMALS = 7;
export const ONE = 10n ** BigInt(DECIMALS);

/** For reading only: cuts to two decimals and never rounds up. */
export function show(amount: bigint): string {
  const [whole = "0", fraction = ""] = formatAmount(amount, DECIMALS).split(".");
  const short = fraction.slice(0, 2).replace(/0+$/, "");
  if (whole === "0" && !short && amount > 0n) return "<0.01";
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ",");
  return short ? `${grouped}.${short}` : grouped;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** Time from now to a moment in Unix seconds. */
export function timeLeft(until: number, now: number): string {
  const minutes = Math.max(1, Math.floor((until - now) / 60));
  if (minutes < 60) return plural(minutes, "minute");
  if (minutes < 48 * 60) return plural(Math.round(minutes / 60), "hour");
  return plural(Math.round(minutes / (24 * 60)), "day");
}

function plural(count: number, unit: string): string {
  return `${String(count)} ${unit}${count === 1 ? "" : "s"}`;
}

export function transactionUrl(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

const REFUSALS: Record<number, string> = {
  10: "There is not enough balance for that amount.",
  13: "Your wallet does not accept AQUA yet.",
  9003: "The vault refused these rules. Check the amounts and the end date.",
  9004: "The amount must be greater than zero.",
};

export function explain(error: unknown): string {
  if (error instanceof WalletProblem) return error.message;
  if (error instanceof UnconfirmedTransaction) {
    return "Stellar has not confirmed it yet. Reload in a minute before you try again.";
  }
  if (error instanceof ContractRefusal) {
    return REFUSALS[error.code] ?? `The vault refused it (${String(error.code)}). Nothing moved.`;
  }
  if (error instanceof Error) return error.message;
  return "Something went wrong. Try again.";
}
