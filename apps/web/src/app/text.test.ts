import { en } from "../i18n/en.ts";
import { es } from "../i18n/es.ts";
import { FaucetProblem } from "./services.ts";
import {
  ContractRefusal,
  SubmissionProblem,
  UnconfirmedTransaction,
  type Vault,
} from "@peep/stellar";
import { describe, expect, it } from "vitest";
import { botState, refusal } from "./checks.ts";
import { explain, show, timeLeft } from "./text.ts";

describe("show", () => {
  it.each([
    [0n, "0"],
    [1n, "0.0000001"],
    [25_000_000n, "2.5"],
    [9_136_199_999n, "913.6199999"],
    [12_345_670_000_000n, "1,234,567"],
  ])("%s", (amount, text) => {
    expect(show(amount)).toBe(text);
  });
});

it("says how long is left", () => {
  expect(timeLeft(10, 0, en)).toBe("1 minute");
  expect(timeLeft(7_200, 0, en)).toBe("2 hours");
  expect(timeLeft(7 * 86_400 - 30, 0, en)).toBe("7 days");
});

it("explains errors in plain words", () => {
  expect(explain(new ContractRefusal(10), en)).toContain("not enough balance");
  expect(explain(new ContractRefusal(9999), en)).toContain("9999");
  expect(explain(new UnconfirmedTransaction("aa"), en)).toContain("before you try again");
  expect(explain("?", en)).toContain("Something went wrong");
});

it("explains the same errors in Spanish", () => {
  expect(explain(new SubmissionProblem("busy"), es)).toContain("ocupada");
  expect(explain(new FaucetProblem(), es)).toContain("XLM de prueba");
  expect(explain(new ContractRefusal(13), es)).toContain("no acepta AQUA");
  expect(explain(new ContractRefusal(9003), es)).toContain("reglas");
  expect(explain(new ContractRefusal(9004), es)).toContain("mayor que cero");
  expect(timeLeft(86_400 * 7, 0, es)).toBe("7 días");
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
    expect(refusal(vault(), 99n, "on", 30n, { quote: 12_000n }, en)).toBeNull();
    expect(refusal(vault(), 99n, "on", 30n, { quote: 11_999n }, en)).toContain(
      "below your minimum",
    );
    expect(refusal(vault(), 99n, "on", 31n, { quote: 99_999n }, en)).toContain(
      "limit per swap or payment",
    );
    expect(
      refusal(vault({ remainingBudget: 29n }), 99n, "on", 30n, { quote: 99_999n }, en),
    ).toContain("budget");
    expect(refusal(vault(), 99n, "on", 30n, { allowance: 30n }, en)).toBeNull();
    expect(refusal(vault(), 99n, "on", 30n, { allowance: 29n }, en)).toContain("can receive only");
    expect(refusal(vault(), 99n, "on", 31n, { allowance: 99n }, en)).toContain("limit per swap");
    expect(refusal(vault(), 29n, "on", 30n, { quote: 99_999n }, en)).toContain(
      "Your vault has only",
    );
    expect(refusal(vault(), 99n, "off", 1n, { quote: 99_999n }, en)).toContain("No swaps");
  });
});
