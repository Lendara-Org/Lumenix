import { describe, expect, it } from "vitest";
import { TESTNET, type Vault } from "@peep/stellar";
import { fakeVault, NOW, OPERATOR } from "../testing.ts";
import type { OrderError } from "./errors.ts";
import { checkVault, minimumOutput } from "./plan.ts";

const policy = fakeVault().policy;
if (!policy) throw new Error("The fake vault needs a policy");

describe("checkVault", () => {
  it("accepts an order at the exact limits", () => {
    const vault = fakeVault({ policy: { ...policy, remainingBudget: 30n, maxPerTrade: 30n } });
    expect(checkVault(vault, 30n, OPERATOR, Number(policy.validUntil))).toBe(vault.policy);
  });

  it.each<[OrderError, Partial<Vault>]>([
    ["VAULT_INVALID", { wasmHash: "00" }],
    ["VAULT_INVALID", { pool: TESTNET.aquarius.router }],
    ["VAULT_INVALID", { tokenIn: TESTNET.assets.AQUA.contract }],
    ["VAULT_INVALID", { tokenOut: TESTNET.assets.XLM.contract }],
    ["NO_PERMISSION", { policy: null }],
    ["NO_PERMISSION", { policy: { ...policy, enabled: false } }],
    ["NO_PERMISSION", { policy: { ...policy, operator: "GOTHER" } }],
    ["POLICY_EXPIRED", { policy: { ...policy, validUntil: BigInt(NOW - 1) } }],
    ["OVER_TRADE_LIMIT", { policy: { ...policy, maxPerTrade: 99n } }],
    ["OVER_BUDGET", { policy: { ...policy, remainingBudget: 99n } }],
  ])("refuses with %s", (code, change) => {
    expect(() => checkVault(fakeVault(change), 100n, OPERATOR, NOW)).toThrow(
      expect.objectContaining({ code }) as Error,
    );
  });
});

describe("minimumOutput", () => {
  const rate = { minRateNum: 400n, minRateDen: 1n };

  it("takes the slippage from the quote", () => {
    expect(minimumOutput(20n, 9_060n, rate, 100)).toBe(8_970n);
  });

  it("never goes below the owner's rate", () => {
    expect(minimumOutput(20n, 8_010n, rate, 100)).toBe(8_000n);
  });

  it("rounds the owner's rate up, like the contract", () => {
    expect(minimumOutput(10n, 4n, { minRateNum: 1n, minRateDen: 3n }, 1_000)).toBe(4n);
  });

  it("refuses a market below the owner's rate", () => {
    expect(() => minimumOutput(20n, 7_999n, rate, 100)).toThrow(
      expect.objectContaining({ code: "PRICE_BELOW_MINIMUM" }) as Error,
    );
  });
});

it("never truncates either minimum and rejects i128 overflow", () => {
  for (let i = 1n; i <= 10_000n; i++) {
    const q = i + 1n;
    const m = minimumOutput(i, q, { minRateNum: 1n, minRateDen: 3n }, 100);
    if (m * 3n < i || m * 10_000n < q * 9900n) throw new Error("Below minimum");
  }
  expect(() =>
    minimumOutput(2n, 2n, { minRateNum: 2n ** 126n, minRateDen: 2n ** 126n }, 1),
  ).toThrow();
});
