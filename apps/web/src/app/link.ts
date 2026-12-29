import { walletChallenge } from "@peep/shared";
import { z } from "zod";

const sessionSchema = z.object({
  session: z
    .object({
      wallet: z.string(),
      xHandle: z.string().nullable(),
      vault: z.string().nullable().optional(),
      generation: z.number().nullable().optional(),
      /** The link of the USDC vault, which is separate. */
      usdc: z.object({ vault: z.string(), generation: z.number().nullable() }).optional(),
    })
    .nullable(),
});
const units = z.string().regex(/^\d+$/).transform(BigInt);
const orderSchema = z
  .object({
    id: z.number().int().positive(),
    status: z.enum(["pending", "submitting", "confirmed", "rejected", "unknown", "failed"]),
    postedAt: z.number().int().positive(),
    amountIn: units,
    amountOut: units.nullable(),
    txHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    error: z.string().nullable(),
    /** Set when the order is a payment. */
    payeeHandle: z.string().nullish(),
  })
  .refine(
    (order) =>
      order.status !== "confirmed" ||
      (order.txHash !== null && order.amountOut !== null && order.amountOut > 0n),
  );
export type OrderSummary = z.infer<typeof orderSchema>;
const challengeSchema = z.object({ nonce: z.string(), message: z.string() });
const startSchema = z.object({ url: z.url({ protocol: /^https$/, hostname: /^x\.com$/ }) });

export type Session = NonNullable<z.infer<typeof sessionSchema>["session"]>;
export type LinkProblemKind = "taken" | "declined" | "not_allowed" | "failed";

/** The X account was not linked. The page turns the kind into words. */
export class LinkProblem extends Error {
  readonly kind: LinkProblemKind;

  constructor(kind: LinkProblemKind) {
    super(`X link problem: ${kind}`);
    this.name = "LinkProblem";
    this.kind = kind;
  }
}

/** Nothing was signed or approved. */
export class PayeeProblem extends Error {
  readonly kind: "missing" | "unsaved" | "noUsdc";

  constructor(kind: PayeeProblem["kind"]) {
    super(`Recipient problem: ${kind}`);
    this.name = "PayeeProblem";
    this.kind = kind;
  }
}

const payeesSchema = z.array(z.object({ handle: z.string(), address: z.string() }));
export type PayeeName = z.infer<typeof payeesSchema>[number];

export interface XLink {
  /** Names the owner gave to the addresses the vault may pay. */
  payees(wallet: string): Promise<PayeeName[]>;
  savePayee(name: PayeeName): Promise<void>;
  /** Null when nobody signed in on this browser, or the API does not answer. */
  session(): Promise<Session | null>;
  orders(wallet: string, vault: string): Promise<OrderSummary[]>;
  /** Proves to the API that the wallet belongs to the visitor. */
  signIn(address: string, sign: (message: string) => Promise<string>): Promise<void>;
  /** The page of X where the visitor gives permission. */
  start(vault?: string): Promise<string>;
  logout(): Promise<void>;
  unlink(): Promise<void>;
}

async function post(path: string, body: object = {}): Promise<unknown> {
  const response = await fetch(`/api${path}`, {
    method: "POST",
    signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!response?.ok) throw new LinkProblem("failed");
  return response.json();
}

export const liveLink: XLink = {
  async orders(wallet, vault) {
    const res = await fetch("/api/me/orders?vault=" + encodeURIComponent(vault), {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new LinkProblem("failed");
    return z
      .object({ wallet: z.literal(wallet), vault: z.literal(vault), orders: z.array(orderSchema) })
      .parse(await res.json()).orders;
  },
  async payees(wallet) {
    const res = await fetch("/api/me/payees", {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new PayeeProblem("unsaved");
    return z.object({ wallet: z.literal(wallet), payees: payeesSchema }).parse(await res.json())
      .payees;
  },
  async savePayee(name) {
    await post("/me/payees", name).catch(() => {
      throw new PayeeProblem("unsaved");
    });
  },
  async session() {
    try {
      return sessionSchema.parse(
        await (
          await fetch("/api/me", { cache: "no-store", signal: AbortSignal.timeout(5000) })
        ).json(),
      ).session;
    } catch {
      return null;
    }
  },
  async signIn(address, sign) {
    const { nonce, message } = challengeSchema.parse(await post("/auth/challenge", { address }));
    const expires = Date.parse(message.split("Expires: ").at(-1) ?? "");
    if (
      !(expires > Date.now()) ||
      message !== walletChallenge(address, window.location.origin, nonce, expires / 1000)
    )
      throw new LinkProblem("failed");
    await post("/auth/verify", { nonce, signature: await sign(message) });
  },
  async logout() {
    await post("/auth/logout");
  },
  async start(vault) {
    return startSchema.parse(await post("/auth/x/start", { vault })).url;
  },
  async unlink() {
    await post("/auth/x/unlink");
  },
};

/** What the API reports in the address when the visitor comes back from X. */
export function linkResult(search: string): LinkProblemKind | null {
  const result = new URLSearchParams(search).get("x");
  if (result === null || result === "linked") return null;
  if (result === "taken" || result === "declined" || result === "not_allowed") return result;
  return "failed";
}
