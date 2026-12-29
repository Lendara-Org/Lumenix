import type { Vault, VaultAsset } from "@peep/stellar";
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

/**
 * Why the vault would refuse this order, or null if it would accept it. A swap brings its quote,
 * and a payment what its recipient may still receive.
 */
export function refusal(
  vault: Vault,
  balance: bigint,
  state: BotState,
  amount: bigint,
  request: { quote: bigint } | { allowance: bigint },
  t: Messages,
  asset: VaultAsset = "XLM",
): string | null {
  if (state !== "on" || !vault.policy) return t.botStates[state].detail;
  const { maxPerTrade, remainingBudget, minRateNum, minRateDen } = vault.policy;
  if (amount > maxPerTrade) return t.refusals.limit(show(maxPerTrade), asset);
  if (amount > remainingBudget) return t.refusals.budget(show(remainingBudget), asset);
  if (amount > balance) return t.refusals.balance(show(balance), asset);
  if ("allowance" in request)
    return amount > request.allowance ? t.refusals.payee(show(request.allowance), asset) : null;
  const { quote } = request;
  if (quote * minRateDen < amount * minRateNum) return t.refusals.price;
  return null;
}

/** True without active rules for this operator, whatever is left of the budget. */
export function needsRules(vault: Vault | null, operator: string | null | undefined): boolean {
  const policy = vault?.policy;
  return (
    !policy?.enabled ||
    policy.operator !== operator ||
    policy.validUntil * 1000n < BigInt(Date.now())
  );
}
