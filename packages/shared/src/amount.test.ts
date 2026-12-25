import { describe, expect, it } from "vitest";
import { formatAmount, parseAmount } from "./index.ts";

describe("parseAmount", () => {
  it.each([
    ["2", 20_000_000n],
    ["2.5", 25_000_000n],
    ["0.0000001", 1n],
    // Above Number.MAX_SAFE_INTEGER, where a float would lose precision.
    ["9007199254.7409931", 90_071_992_547_409_931n],
  ])("reads %s exactly", (text, expected) => {
    expect(parseAmount(text, 7)).toBe(expected);
  });

  it.each(["", "0", "0.0", "-1", "+1", "1e3", "1,5", ".5", "1.", " 1", "0x10", "٢", "all"])(
    "rejects %j",
    (text) => {
      expect(() => parseAmount(text, 7)).toThrow();
    },
  );

  it("rejects more decimals than the token has", () => {
    expect(() => parseAmount("0.00000001", 7)).toThrow("more than 7 decimals");
  });

  it("accepts the i128 maximum and rejects anything above it", () => {
    const max = 2n ** 127n - 1n;
    expect(parseAmount(max.toString(), 0)).toBe(max);
    expect(() => parseAmount((max + 1n).toString(), 0)).toThrow("too large");
  });
});

describe("formatAmount", () => {
  it.each([
    [0n, 7, "0"],
    [1n, 7, "0.0000001"],
    [25_000_000n, 7, "2.5"],
    [20_000_000n, 7, "2"],
    [42n, 0, "42"],
  ])("writes %s with %s decimals as %s", (amount, decimals, expected) => {
    expect(formatAmount(amount, decimals)).toBe(expected);
  });

  it("rejects negative amounts", () => {
    expect(() => formatAmount(-1n, 7)).toThrow();
  });
});
