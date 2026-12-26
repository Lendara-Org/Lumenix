import { describe, expect, it } from "vitest";
import { parseCommand } from "./index.ts";

const options = {
  handle: "LumenixBot",
  assets: { XLM: { decimals: 7 }, AQUA: { decimals: 7 } },
};
const parse = (text: string) => parseCommand(text, options);

describe("parseCommand", () => {
  it("reads a swap", () => {
    expect(parse("@LumenixBot swap 2 XLM to AQUA")).toEqual({
      kind: "swap",
      amountIn: 20_000_000n,
      from: "XLM",
      to: "AQUA",
    });
  });

  it("ignores case and extra spaces", () => {
    expect(parse("  @lumenixbot  QUOTE 0.5 xlm\nTO aqua ")).toEqual({
      kind: "quote",
      amountIn: 5_000_000n,
      from: "XLM",
      to: "AQUA",
    });
  });

  it("reads a status request", () => {
    expect(parse("@LumenixBot status")).toEqual({ kind: "status" });
  });

  it.each([
    ["swap 2 XLM to AQUA", "NOT_ADDRESSED"],
    ["@OtherBot swap 2 XLM to AQUA", "NOT_ADDRESSED"],
    ["@LumenixBot2 swap 2 XLM to AQUA", "NOT_ADDRESSED"],
    ["@OtherBot @LumenixBot swap 2 XLM to AQUA", "NOT_ADDRESSED"],
    ["", "NOT_ADDRESSED"],
    ["@LumenixBot", "UNKNOWN_COMMAND"],
    ["@LumenixBot @OtherBot swap 2 XLM to AQUA", "UNKNOWN_COMMAND"],
    ["@LumenixBot please swap 2 XLM to AQUA", "UNKNOWN_COMMAND"],
    ["@LumenixBot swap 2 XLM to AQUA now", "UNKNOWN_COMMAND"],
    ["@LumenixBot swap 2 XLM to AQUA swap 2 XLM to AQUA", "UNKNOWN_COMMAND"],
    ["@LumenixBot swap 2 XLM", "UNKNOWN_COMMAND"],
    ["@LumenixBot withdraw 2 XLM to GABC", "UNKNOWN_COMMAND"],
    [`@LumenixBot swap 2 XLM to AQUA${" ".repeat(300)}`, "UNKNOWN_COMMAND"],
    ["@LumenixBot swap 2 XLM to XLM", "UNKNOWN_ASSET"],
    ["@LumenixBot swap 2 BTC to AQUA", "UNKNOWN_ASSET"],
    ["@LumenixBot swap 2 XLM to constructor", "UNKNOWN_ASSET"],
    // The first letter is a Cyrillic look-alike.
    ["@LumenixBot swap 2 \u0425LM to AQUA", "UNKNOWN_ASSET"],
    ["@LumenixBot swap 0 XLM to AQUA", "BAD_AMOUNT"],
    ["@LumenixBot swap -2 XLM to AQUA", "BAD_AMOUNT"],
    ["@LumenixBot swap 2,5 XLM to AQUA", "BAD_AMOUNT"],
    ["@LumenixBot swap 1e3 XLM to AQUA", "BAD_AMOUNT"],
    ["@LumenixBot swap 0.00000001 XLM to AQUA", "BAD_AMOUNT"],
    [`@LumenixBot swap ${"9".repeat(60)} XLM to AQUA`, "BAD_AMOUNT"],
    // Arabic-Indic digit two.
    ["@LumenixBot swap \u0662 XLM to AQUA", "BAD_AMOUNT"],
  ])("refuses %j as %s", (text, reason) => {
    expect(parse(text)).toEqual({ kind: "invalid", reason });
  });
});
