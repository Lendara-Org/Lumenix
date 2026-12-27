import { formatAmount, parseCommand, type InvalidReason } from "@peep/shared";
import { BOT_HANDLE } from "../bot.ts";

const DECIMALS = 7;
const ASSETS = { XLM: { decimals: DECIMALS }, AQUA: { decimals: DECIMALS } };

/** From a real testnet swap: 2 XLM bought 905 AQUA. */
const SAMPLE_AQUA_PER_XLM = 4525n;

export interface PracticeResult {
  verdict: "pass" | "blocked" | "unclear";
  title: string;
  detail: string;
}

const HINTS: Record<InvalidReason, string> = {
  NOT_ADDRESSED: `Start with @${BOT_HANDLE}, or the bot will not read it.`,
  UNKNOWN_COMMAND: `Write only the command: @${BOT_HANDLE} swap 2 XLM to AQUA`,
  UNKNOWN_ASSET: "Peep only swaps XLM to AQUA for now.",
  BAD_AMOUNT: "Use a plain number, such as 2 or 2.5.",
};

/** Reads a post with the bot's own parser and applies one sample limit. */
export function practice(post: string, limitXlm: number): PracticeResult {
  const command = parseCommand(post, { handle: BOT_HANDLE, assets: ASSETS });
  if (command.kind === "invalid") {
    return { verdict: "unclear", title: "Not a command", detail: HINTS[command.reason] };
  }
  if (command.kind === "status") {
    return { verdict: "pass", title: "Answers", detail: "Peep replies with your last swap." };
  }
  if (command.from !== "XLM") {
    return { verdict: "unclear", title: "Not a command", detail: HINTS.UNKNOWN_ASSET };
  }

  const sold = `${formatAmount(command.amountIn, DECIMALS)} XLM`;
  const bought = `${String((command.amountIn * SAMPLE_AQUA_PER_XLM) / 10n ** 8n)} AQUA`;
  if (command.kind === "quote") {
    return {
      verdict: "pass",
      title: "Answers",
      detail: `${sold} would get about ${bought}. Nothing moves.`,
    };
  }
  if (command.amountIn > BigInt(limitXlm) * 10n ** BigInt(DECIMALS)) {
    return {
      verdict: "blocked",
      title: "Blocked",
      detail: `${sold} is over your ${String(limitXlm)} XLM limit. Nothing moves.`,
    };
  }
  return {
    verdict: "pass",
    title: "Would swap",
    detail: `You sell ${sold} and get about ${bought} in your wallet.`,
  };
}
