import { formatAmount } from "@peep/shared";
import { TESTNET } from "@peep/stellar";
import type { MentionOutcome } from "../mentions.ts";
import { ORDER_ERRORS } from "../orders/errors.ts";
import type { Order } from "../orders/store.ts";

type Refusal = Extract<MentionOutcome, { kind: "refused" }>["reason"];

export const NO_PRICE = "Aquarius gave no price for that amount. Nothing moved.";

/** Replies carry no links, because X charges about thirteen times more for them. */
export function refusalReply(reason: Refusal, handle: string): string {
  switch (reason) {
    case "NOT_ADDRESSED":
    case "UNKNOWN_COMMAND":
      return `I only understand commands like this one: @${handle} swap 2 XLM to AQUA`;
    case "UNKNOWN_ASSET":
      return "I can only swap XLM to AQUA for now. Nothing moved.";
    case "BAD_AMOUNT":
      return "I could not read the amount. Use a plain number, such as 2 or 2.5. Nothing moved.";
    case "NOT_LINKED":
      return "Your X account is not linked to a vault yet. Link it in the Peep dashboard first.";
    case "POSTED_BEFORE_LINKING":
      return "That post is older than your link with Peep, so I did not run it. Post it again.";
  }
}

export function quoteReply(amountIn: bigint, amountOut: bigint): string {
  return `${xlm(amountIn)} gets about ${aqua(amountOut)} right now on Stellar testnet. Nothing moved.`;
}

export function orderReply(order: Order | undefined): string {
  if (!order) return "You have no swaps yet.";
  const amount = xlm(order.amountIn);
  const hash = order.txHash ? `\nTransaction: ${order.txHash}` : "";
  switch (order.status) {
    case "pending":
    case "submitting":
      return `Your swap of ${amount} is on its way.`;
    case "confirmed":
      return `Swapped ${amount} for ${aqua(order.amountOut ?? 0n)} on Stellar testnet.${hash}`;
    case "rejected":
      return `Blocked: ${amount}. ${reason(order)} Nothing moved.`;
    case "failed":
      return `The swap of ${amount} failed. ${reason(order)}${hash}`;
    case "unknown":
      return `I could not verify the swap of ${amount}. Check your wallet before you try again.${hash}`;
  }
}

function reason(order: Order): string {
  return order.error ? ORDER_ERRORS[order.error] : "";
}

function xlm(amount: bigint): string {
  return `${formatAmount(amount, TESTNET.assets.XLM.decimals)} XLM`;
}

function aqua(amount: bigint): string {
  return `${formatAmount(amount, TESTNET.assets.AQUA.decimals)} AQUA`;
}
