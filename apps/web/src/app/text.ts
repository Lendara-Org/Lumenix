import { formatAmount } from "@peep/shared";
import { ContractRefusal, SubmissionProblem, UnconfirmedTransaction } from "@peep/stellar";
import type { Messages } from "../i18n/en.ts";
import { FaucetProblem } from "./services.ts";
import { LinkProblem, PayeeProblem } from "./link.ts";
import { WalletProblem } from "./wallet.ts";

/** XLM and AQUA both have 7. */
export const DECIMALS = 7;
export const ONE = 10n ** BigInt(DECIMALS);

/** Keep all significant base units, using the same decimal point as commands. */
export function show(amount: bigint): string {
  const [whole = "0", fraction = ""] = formatAmount(amount, DECIMALS).split(".");

  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ",");
  return fraction ? `${grouped}.${fraction}` : grouped;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** Time from now to a moment in Unix seconds. */
export function timeLeft(until: number, now: number, { units }: Messages): string {
  const minutes = Math.max(1, Math.floor((until - now) / 60));
  if (minutes < 60) return units.minute(minutes);
  if (minutes < 48 * 60) return units.hour(Math.round(minutes / 60));
  return units.day(Math.round(minutes / (24 * 60)));
}

export function transactionUrl(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

export function explain(error: unknown, { errors }: Messages): string {
  if (error instanceof WalletProblem) return errors.wallet[error.kind];
  if (error instanceof SubmissionProblem) return errors.submission[error.kind];
  if (error instanceof UnconfirmedTransaction) return errors.unconfirmed;
  if (error instanceof LinkProblem) return errors.link[error.kind];
  if (error instanceof PayeeProblem) return errors.payee[error.kind];
  if (error instanceof FaucetProblem) return errors.faucet;
  if (error instanceof ContractRefusal) {
    switch (error.code) {
      case 10:
        return errors.balance;
      case 13:
        return errors.trustline;
      case 9003:
        return errors.policy;
      case 9004:
        return errors.amount;
      case 9019:
        return errors.tooManyPayees;
      default:
        return errors.refused(String(error.code));
    }
  }
  return errors.unknown;
}
