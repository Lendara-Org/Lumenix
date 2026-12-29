import { describe, expect, it } from "vitest";
import { parseCommand } from "./index.ts";

const options = {
  handle: "peep",
  assets: { XLM: { decimals: 7 }, AQUA: { decimals: 7 } },
};
const parse = (text: string) => parseCommand(text, options);

describe("parseCommand", () => {
  it("reads a swap", () => {
    expect(parse("@peep swap 2 XLM to AQUA")).toEqual({
      kind: "swap",
      amountIn: 20_000_000n,
      from: "XLM",
      to: "AQUA",
    });
  });

  it("ignores case and extra spaces", () => {
    expect(parse("  @Peep  QUOTE 0.5 xlm\nTO aqua ")).toEqual({
      kind: "quote",
      amountIn: 5_000_000n,
      from: "XLM",
      to: "AQUA",
    });
  });

  it.each(["@peep send 2.5 XLM to @Ar3lisa", "@peep SEND 2.5 xlm to ar3lisa"])(
    "reads %j",
    (text) => {
      expect(parse(text)).toEqual({
        kind: "send",
        amountIn: 25_000_000n,
        asset: "XLM",
        to: "ar3lisa",
      });
    },
  );

  it("reads a status request", () => {
    expect(parse("@peep status")).toEqual({ kind: "status" });
  });

  it.each([
    ["swap 2 XLM to AQUA", "NOT_ADDRESSED"],
    ["@OtherBot swap 2 XLM to AQUA", "NOT_ADDRESSED"],
    ["@peep2 swap 2 XLM to AQUA", "NOT_ADDRESSED"],
    ["@OtherBot @peep swap 2 XLM to AQUA", "NOT_ADDRESSED"],
    ["", "NOT_ADDRESSED"],
    ["@peep", "UNKNOWN_COMMAND"],
    ["@peep @OtherBot swap 2 XLM to AQUA", "UNKNOWN_COMMAND"],
    ["@peep please swap 2 XLM to AQUA", "UNKNOWN_COMMAND"],
    ["@peep swap 2 XLM to AQUA now", "UNKNOWN_COMMAND"],
    ["@peep swap 2 XLM to AQUA swap 2 XLM to AQUA", "UNKNOWN_COMMAND"],
    ["@peep swap 2 XLM", "UNKNOWN_COMMAND"],
    ["@peep withdraw 2 XLM to GABC", "UNKNOWN_COMMAND"],
    [`@peep swap 2 XLM to AQUA${" ".repeat(300)}`, "UNKNOWN_COMMAND"],
    ["@peep send 2 XLM to @ana @bea", "UNKNOWN_COMMAND"],
    ["@peep send 2 XLM to @ana now", "UNKNOWN_COMMAND"],
    ["@peep send 2 XLM", "UNKNOWN_COMMAND"],
    ["@peep send 2 XLM to @a_name_that_is_too_long", "UNKNOWN_COMMAND"],
    // A Cyrillic look-alike in the name.
    ["@peep send 2 XLM to @\u0430na", "UNKNOWN_COMMAND"],
    ["@peep send 2 USDC to @ana", "UNKNOWN_ASSET"],
    ["@peep send 0 XLM to @ana", "BAD_AMOUNT"],
    ["@peep send -2 XLM to @ana", "BAD_AMOUNT"],
    ["@peep swap 2 XLM to XLM", "UNKNOWN_ASSET"],
    ["@peep swap 2 BTC to AQUA", "UNKNOWN_ASSET"],
    ["@peep swap 2 XLM to constructor", "UNKNOWN_ASSET"],
    // The first letter is a Cyrillic look-alike.
    ["@peep swap 2 \u0425LM to AQUA", "UNKNOWN_ASSET"],
    ["@peep swap 0 XLM to AQUA", "BAD_AMOUNT"],
    ["@peep swap -2 XLM to AQUA", "BAD_AMOUNT"],
    ["@peep swap 2,5 XLM to AQUA", "BAD_AMOUNT"],
    ["@peep swap 1e3 XLM to AQUA", "BAD_AMOUNT"],
    ["@peep swap 0.00000001 XLM to AQUA", "BAD_AMOUNT"],
    [`@peep swap ${"9".repeat(60)} XLM to AQUA`, "BAD_AMOUNT"],
    // Arabic-Indic digit two.
    ["@peep swap \u0662 XLM to AQUA", "BAD_AMOUNT"],
  ])("refuses %j as %s", (text, reason) => {
    expect(parse(text)).toEqual({ kind: "invalid", reason });
  });
});
