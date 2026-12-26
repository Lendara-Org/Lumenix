import { TESTNET, type Vault, type VaultPolicy } from "@lumenix/stellar";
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
): VaultPolicy {
  const { aquarius, assets, vaultWasmHashes } = TESTNET;
  if (
    !vaultWasmHashes.some((hash) => hash === vault.wasmHash) ||
    vault.pool !== aquarius.pool ||
    vault.tokenIn !== assets.XLM.contract ||
    vault.tokenOut !== assets.AQUA.contract
  ) {
    throw new OrderRefusal("VAULT_INVALID");
  }

  const { policy } = vault;
  if (!policy?.enabled || policy.operator !== operator) throw new OrderRefusal("NO_PERMISSION");
  if (BigInt(now) > policy.validUntil) throw new OrderRefusal("POLICY_EXPIRED");
  if (amountIn > policy.maxPerTrade) throw new OrderRefusal("OVER_TRADE_LIMIT");
  if (amountIn > policy.remainingBudget) throw new OrderRefusal("OVER_BUDGET");
  return policy;
}

/** The least the owner may receive: the quote minus slippage, never under the policy. */
export function minimumOutput(
  amountIn: bigint,
  quoted: bigint,
  policy: Pick<VaultPolicy, "minRateNum" | "minRateDen">,
  slippageBps: number,
): bigint {
  // Rounded up, like the contract.
  const floor = (amountIn * policy.minRateNum + policy.minRateDen - 1n) / policy.minRateDen;
  if (quoted < floor) throw new OrderRefusal("PRICE_BELOW_MINIMUM");
  const accepted = (quoted * BigInt(10_000 - slippageBps)) / 10_000n;
  return accepted > floor ? accepted : floor;
}
