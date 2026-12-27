import type { Vault } from "@peep/stellar";
import type { Messages } from "../i18n/en.ts";
import { show } from "./text.ts";

export type BotState = "on" | "off" | "expired" | "spent" | "empty" | "outdated";

/** What the bot can do now, by the same rules the vault applies. */
export function botState(
  vault: Vault,
  balance: bigint,
  operator: string | null,
  now: number,
): BotState {
  const { policy } = vault;
  if (!policy?.enabled) return "off";
  if (BigInt(now) > policy.validUntil) return "expired";
  if (operator && policy.operator !== operator) return "outdated";
  if (policy.remainingBudget === 0n) return "spent";
  if (balance === 0n) return "empty";
  return "on";
}

/** Why the vault would refuse this swap, or null if it would accept it. */
export function refusal(
  vault: Vault,
  balance: bigint,
  state: BotState,
  amount: bigint,
  quote: bigint,
  t: Messages,
): string | null {
  if (state !== "on" || !vault.policy) return t.botStates[state].detail;
  const { maxPerTrade, remainingBudget, minRateNum, minRateDen } = vault.policy;
  if (amount > maxPerTrade) return t.refusals.limit(show(maxPerTrade));
  if (amount > remainingBudget) return t.refusals.budget(show(remainingBudget));
  if (amount > balance) return t.refusals.balance(show(balance));
  if (quote * minRateDen < amount * minRateNum) return t.refusals.price;
  return null;
}
