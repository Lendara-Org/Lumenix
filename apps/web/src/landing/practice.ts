import { formatAmount, parseCommand } from "@peep/shared";
import type { Messages } from "../i18n/en.ts";
import { BOT_HANDLE } from "../bot.ts";

const DECIMALS = 7;
const ASSETS = {
  XLM: { decimals: DECIMALS },
  AQUA: { decimals: DECIMALS },
  USDC: { decimals: DECIMALS },
};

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
  if (command.kind === "status") {
    return { verdict: "pass", title: t.answers, detail: t.status };
  }
  const asset = command.kind === "send" ? command.asset : command.from;
  if (asset !== "XLM" && !(command.kind === "send" && asset === "USDC")) {
    return { verdict: "unclear", title: t.notCommand, detail: t.hints.UNKNOWN_ASSET() };
  }
  if (command.kind !== "send" && command.to !== "AQUA") {
    return { verdict: "unclear", title: t.notCommand, detail: t.hints.UNKNOWN_ASSET() };
  }

  const sold = `${formatAmount(command.amountIn, DECIMALS)} ${asset}`;
  const limit = BigInt(limitXlm) * 10n ** BigInt(DECIMALS);
  if (command.kind !== "quote" && command.amountIn > limit) {
    return {
      verdict: "blocked",
      title: t.blocked,
      detail: t.over(sold, `${String(limitXlm)} ${asset}`),
    };
  }
  if (command.kind === "send") {
    return { verdict: "pass", title: t.wouldPay, detail: t.sent(sold, command.to) };
  }

  const bought = `${String((command.amountIn * SAMPLE_AQUA_PER_XLM) / 10n ** 8n)} AQUA`;
  if (command.kind === "quote") {
    return {
      verdict: "pass",
      title: t.answers,
      detail: t.quote(sold, bought),
    };
  }
  return {
    verdict: "pass",
    title: t.wouldSwap,
    detail: t.pass(sold, bought),
  };
}
