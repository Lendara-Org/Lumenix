import { parseAmount } from "./amount.ts";

export type Command =
  | { kind: "swap" | "quote"; amountIn: bigint; from: string; to: string }
  | {
      kind: "send";
      amountIn: bigint;
      asset: string;
      /** Handle in lower case, without the at sign. */ to: string;
    }
  | { kind: "status" }
  | { kind: "invalid"; reason: InvalidReason };

export type InvalidReason = "NOT_ADDRESSED" | "UNKNOWN_COMMAND" | "UNKNOWN_ASSET" | "BAD_AMOUNT";

interface ParserOptions {
  /** The bot's handle, without the at sign. */
  handle: string;
  /** Known symbols in upper case, with their decimals. */
  assets: Readonly<Record<string, { decimals: number }>>;
}

const MAX_LENGTH = 280;
const TRADE = /^(swap|quote) (\S+) (\S+) to (\S+)$/i;
const SEND = /^send (\S+) (\S+) to @?(\w{1,15})$/i;

/**
 * Reads one command. The whole post must be the mention and the command, so
 * extra words, a second command or a mention out of place are refused, never guessed.
 */
export function parseCommand(text: string, { handle, assets }: ParserOptions): Command {
  const words = text.trim().split(/\s+/);
  if (words[0]?.toLowerCase() !== `@${handle.toLowerCase()}`) return invalid("NOT_ADDRESSED");
  if (text.length > MAX_LENGTH) return invalid("UNKNOWN_COMMAND");

  const command = words.slice(1).join(" ");
  if (/^status$/i.test(command)) return { kind: "status" };

  const [, sent = "", sentAsset = "", recipient] = SEND.exec(command) ?? [];
  if (recipient) {
    const symbol = sentAsset.toUpperCase();
    const asset = Object.hasOwn(assets, symbol) ? assets[symbol] : undefined;
    if (!asset) return invalid("UNKNOWN_ASSET");
    try {
      const amountIn = parseAmount(sent, asset.decimals);
      return { kind: "send", amountIn, asset: symbol, to: recipient.toLowerCase() };
    } catch {
      return invalid("BAD_AMOUNT");
    }
  }

  const [, verb, amount = "", fromText = "", toText = ""] = TRADE.exec(command) ?? [];
  if (!verb) return invalid("UNKNOWN_COMMAND");

  const from = fromText.toUpperCase();
  const to = toText.toUpperCase();
  const asset = Object.hasOwn(assets, from) ? assets[from] : undefined;
  if (!asset || !Object.hasOwn(assets, to) || from === to) return invalid("UNKNOWN_ASSET");

  try {
    const amountIn = parseAmount(amount, asset.decimals);
    return { kind: verb.toLowerCase() === "swap" ? "swap" : "quote", amountIn, from, to };
  } catch {
    return invalid("BAD_AMOUNT");
  }
}

function invalid(reason: InvalidReason): Command {
  return { kind: "invalid", reason };
}
