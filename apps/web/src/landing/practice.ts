import { formatAmount, parseCommand } from "@peep/shared";
import type { Messages } from "../i18n/en.ts";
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

/** Reads a post with the bot's own parser and applies one sample limit. */
export function practice(post: string, limitXlm: number, t: Messages["practice"]): PracticeResult {
  const command = parseCommand(post, { handle: BOT_HANDLE, assets: ASSETS });
  if (command.kind === "invalid") {
    return { verdict: "unclear", title: t.notCommand, detail: t.hints[command.reason](BOT_HANDLE) };
  }
  // Payments are not offered on the site yet.
  if (command.kind === "send") {
    const detail = t.hints.UNKNOWN_COMMAND(BOT_HANDLE);
    return { verdict: "unclear", title: t.notCommand, detail };
  }
  if (command.kind === "status") {
    return { verdict: "pass", title: t.answers, detail: t.status };
  }
  if (command.from !== "XLM") {
    return { verdict: "unclear", title: t.notCommand, detail: t.hints.UNKNOWN_ASSET() };
  }

  const sold = `${formatAmount(command.amountIn, DECIMALS)} XLM`;
  const bought = `${String((command.amountIn * SAMPLE_AQUA_PER_XLM) / 10n ** 8n)} AQUA`;
  if (command.kind === "quote") {
    return {
      verdict: "pass",
      title: t.answers,
      detail: t.quote(sold, bought),
    };
  }
  if (command.amountIn > BigInt(limitXlm) * 10n ** BigInt(DECIMALS)) {
    return {
      verdict: "blocked",
      title: t.blocked,
      detail: t.over(sold, String(limitXlm)),
    };
  }
  return {
    verdict: "pass",
    title: t.wouldSwap,
    detail: t.pass(sold, bought),
  };
}
