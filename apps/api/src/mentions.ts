import { parseCommand, type InvalidReason } from "@peep/shared";
import { TESTNET, type SwapGateway, type VaultAsset } from "@peep/stellar";
import type { OrderQueue } from "./persistence.ts";
import type { Order, OrderSource } from "./orders/store.ts";

export interface Mention {
  source: OrderSource;
  /** Id of the post. The same post never creates two orders. */
  sourceId: string;
  /** The author's id as reported by X, never taken from the text. */
  authorId: string;
  text: string;
  /** Unix seconds. */
  postedAt: number;
}

export type MentionOutcome =
  | { kind: "order"; order: Order }
  | { kind: "quote"; amountIn: bigint; amountOut: bigint }
  | { kind: "status"; order: Order | undefined }
  | {
      kind: "refused";
      reason: InvalidReason | "NOT_LINKED" | "POSTED_BEFORE_LINKING" | "PAYEE_UNKNOWN";
    };

/** Turns a mention into an order or an answer. It never moves funds itself. */
export async function handleMention(
  mention: Mention,
  deps: { store: OrderQueue; quote: SwapGateway["quote"]; handle: string },
): Promise<MentionOutcome> {
  const command = parseCommand(mention.text, { handle: deps.handle, assets: TESTNET.assets });
  if (command.kind === "invalid") return refused(command.reason);
  // An XLM vault can sell it for AQUA or send it. A USDC vault only sends it.
  let asset: VaultAsset = "XLM";
  if (command.kind === "send") {
    if (command.asset === "USDC") asset = "USDC";
    else if (command.asset !== "XLM") return refused("UNKNOWN_ASSET");
  } else if (command.kind !== "status" && (command.from !== "XLM" || command.to !== "AQUA")) {
    return refused("UNKNOWN_ASSET");
  }
  if (command.kind === "quote") {
    const { amountIn } = command;
    return { kind: "quote", amountIn, amountOut: await deps.quote(amountIn) };
  }

  const account =
    (await deps.store.findAccount(mention.authorId, asset)) ??
    (command.kind === "status"
      ? await deps.store.findAccount(mention.authorId, "USDC")
      : undefined);
  if (!account) return refused("NOT_LINKED");
  if (command.kind === "status") {
    return { kind: "status", order: await deps.store.latestOf(account.userId) };
  }
  if (mention.source === "x" && mention.postedAt <= account.linkedAt)
    return refused("POSTED_BEFORE_LINKING");

  // The post only picks a name. The address is the one saved for this owner.
  const payee =
    command.kind === "send" ? await deps.store.findPayee(account.userId, command.to) : undefined;
  if (command.kind === "send" && !payee) return refused("PAYEE_UNKNOWN");

  const order = await deps.store.create({
    source: mention.source,
    sourceId: mention.sourceId,
    userId: account.userId,
    authorId: mention.authorId,
    vault: account.vault,
    amountIn: command.amountIn,
    postedAt: mention.postedAt,
    ...(payee && { payee }),
  });
  return { kind: "order", order };
}

function refused(reason: Extract<MentionOutcome, { kind: "refused" }>["reason"]): MentionOutcome {
  return { kind: "refused", reason };
}
