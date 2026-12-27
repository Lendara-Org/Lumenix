import { ContractRefusal, UnconfirmedTransaction, type Vault } from "@peep/stellar";
import { describe, expect, it } from "vitest";
import { botState, refusal } from "./checks.ts";
import { explain, show, timeLeft } from "./text.ts";

describe("show", () => {
  it.each([
    [0n, "0"],
    [1n, "<0.01"],
    [25_000_000n, "2.5"],
    [9_136_199_999n, "913.61"],
    [12_345_670_000_000n, "1,234,567"],
  ])("%s", (amount, text) => {
    expect(show(amount)).toBe(text);
  });
});

it("says how long is left", () => {
  expect(timeLeft(10, 0)).toBe("1 minute");
  expect(timeLeft(7_200, 0)).toBe("2 hours");
  expect(timeLeft(7 * 86_400 - 30, 0)).toBe("7 days");
});

it("explains errors in plain words", () => {
  expect(explain(new ContractRefusal(10))).toContain("not enough balance");
  expect(explain(new ContractRefusal(9999))).toContain("9999");
  expect(explain(new UnconfirmedTransaction("aa"))).toContain("before you try again");
  expect(explain("?")).toContain("Something went wrong");
});

describe("what the vault would answer", () => {
  const policy = {
    operator: "BOT",
    enabled: true,
    maxPerTrade: 30n,
    remainingBudget: 50n,
    minRateNum: 400n,
    minRateDen: 1n,
    validUntil: 100n,
  };
  const vault = (change: object = {}) => ({ policy: { ...policy, ...change } }) as Vault;

  it("knows why the bot cannot swap", () => {
    expect(botState(vault(), 9n, "BOT", 100)).toBe("on");
    expect(botState(vault({ enabled: false }), 9n, "BOT", 1)).toBe("off");
    expect(botState(vault(), 9n, "BOT", 101)).toBe("expired");
    expect(botState(vault(), 9n, "OTHER", 1)).toBe("outdated");
    expect(botState(vault({ remainingBudget: 0n }), 9n, "BOT", 1)).toBe("spent");
    expect(botState(vault(), 0n, null, 1)).toBe("empty");
  });

  it("applies each rule at its exact limit", () => {
    expect(refusal(vault(), 99n, "on", 30n, 12_000n)).toBeNull();
    expect(refusal(vault(), 99n, "on", 30n, 11_999n)).toContain("below your minimum");
    expect(refusal(vault(), 99n, "on", 31n, 99_999n)).toContain("limit per swap");
    expect(refusal(vault({ remainingBudget: 29n }), 99n, "on", 30n, 99_999n)).toContain("budget");
    expect(refusal(vault(), 29n, "on", 30n, 99_999n)).toContain("Your vault has only");
    expect(refusal(vault(), 99n, "off", 1n, 99_999n)).toContain("No swaps");
  });
});
