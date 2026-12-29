import { trustedVault, type Vault, type VaultPolicy } from "@peep/stellar";
import { OrderRefusal } from "./errors.ts";

/**
 * Refuses early, with a readable reason, what the contract would refuse anyway.
 * The contract remains the one that enforces the limits.
 */
export function checkVault(
  vault: Vault,
  amountIn: bigint,
  operator: string,
  now: number,
  owner = vault.owner,
): VaultPolicy {
  if (!trustedVault(vault, owner)) {
    throw new OrderRefusal("VAULT_INVALID");
  }

  const { policy } = vault;
  if (!policy?.enabled || policy.operator !== operator) throw new OrderRefusal("NO_PERMISSION");
  if (BigInt(now) > policy.validUntil) throw new OrderRefusal("POLICY_EXPIRED");
  if (amountIn > policy.maxPerTrade) throw new OrderRefusal("OVER_TRADE_LIMIT");
  if (amountIn > policy.remainingBudget) throw new OrderRefusal("OVER_BUDGET");
  return policy;
}

/** The same early check, for the recipient of a payment. */
export function checkPayee(vault: Vault, payee: string, amount: bigint): void {
  const allowance = Object.hasOwn(vault.payees, payee) ? vault.payees[payee] : undefined;
  if (allowance === undefined) throw new OrderRefusal("PAYEE_NOT_APPROVED");
  if (amount > allowance) throw new OrderRefusal("OVER_PAYEE_LIMIT");
}

/** The least the owner may receive: the quote minus slippage, never under the policy. */
export function minimumOutput(
  amountIn: bigint,
  quoted: bigint,
  policy: Pick<VaultPolicy, "minRateNum" | "minRateDen">,
  slippageBps: number,
): bigint {
  const max = (1n << 127n) - 1n;
  if (
    amountIn <= 0n ||
    amountIn * policy.minRateNum > max ||
    quoted > max ||
    policy.minRateDen <= 0n ||
    policy.minRateNum <= 0n ||
    !Number.isInteger(slippageBps) ||
    slippageBps < 0 ||
    slippageBps > 1000
  )
    throw new OrderRefusal("REFUSED");
  // Both minimums round up.
  const floor = (amountIn * policy.minRateNum + policy.minRateDen - 1n) / policy.minRateDen;
  if (quoted < floor) throw new OrderRefusal("PRICE_BELOW_MINIMUM");
  const accepted = (quoted * BigInt(10_000 - slippageBps) + 9999n) / 10_000n;
  return accepted > floor ? accepted : floor;
}
