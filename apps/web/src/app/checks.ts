import type { Vault } from "@peep/stellar";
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

export const BOT_STATES: Record<BotState, { label: string; detail: string }> = {
  on: { label: "On", detail: "Peep can swap, inside your rules." },
  off: { label: "Off", detail: "No swaps. Set new rules to turn it on." },
  expired: { label: "Rules ended", detail: "No swaps. Set new rules to go on." },
  spent: { label: "Budget used", detail: "No swaps. Set new rules to go on." },
  empty: { label: "Vault empty", detail: "Deposit XLM so that Peep can swap." },
  outdated: { label: "Needs new rules", detail: "Peep has a new account. Save your rules again." },
};

/** Why the vault would refuse this swap, or null if it would accept it. */
export function refusal(
  vault: Vault,
  balance: bigint,
  state: BotState,
  amount: bigint,
  quote: bigint,
): string | null {
  if (state !== "on" || !vault.policy) return BOT_STATES[state].detail;
  const { maxPerTrade, remainingBudget, minRateNum, minRateDen } = vault.policy;
  if (amount > maxPerTrade) return `Over your ${show(maxPerTrade)} XLM limit per swap.`;
  if (amount > remainingBudget) return `Only ${show(remainingBudget)} XLM left in your budget.`;
  if (amount > balance) return `Your vault has only ${show(balance)} XLM.`;
  if (quote * minRateDen < amount * minRateNum) return "The price is below your minimum now.";
  return null;
}
