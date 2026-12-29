import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { parseAmount } from "@peep/shared";
import { verifyPayment, type PaymentNetwork, type PaymentTerms } from "@peep/stellar";
import { AuthStore } from "../auth/store.ts";
import type { XUser } from "../auth/x.ts";
import { PaymentStore, type Payment } from "./store.ts";
import { ReceivingIdentity, type PaymentDirectory } from "./identity.ts";

const id = z.string().regex(/^[0-9a-f]{32}$/);
const address = z.string().regex(/^G[A-Z2-7]{55}$/);
const input = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("demo"), wallet: address, role: z.enum(["Sol", "Luna", "Nico"]) }),
  z.strictObject({ op: z.enum(["list", "link", "unlink"]), wallet: address }),
  z.strictObject({
    op: z.literal("bind"),
    wallet: address,
    nonce: z.string().length(43),
    signature: z.base64().length(88),
  }),
  z.strictObject({
    op: z.literal("create"),
    wallet: address,
    handle: z.string().regex(/^@?\w{1,15}$/),
    decimal: z.string().max(32),
    key: z.uuid(),
  }),
  z.strictObject({ op: z.enum(["accept", "cancel", "prepare", "reconcile"]), id, wallet: address }),
  z.strictObject({
    op: z.literal("submit"),
    id,
    wallet: address,
    signed: z.string().min(1).max(1024),
  }),
]);

export interface DemoAccess {
  register(wallet: string, role: string): boolean;
  identity(wallet: string): XUser;
  balance(wallet: string): string;
}
export interface PaymentOptions {
  db: DatabaseSync;
  now: () => number;
  site: string;
  users: ReadonlyMap<string, string>;
  allowedHandles: readonly string[];
  pilotWallets?: ReadonlySet<string>;
  network: PaymentNetwork;
  directory: PaymentDirectory;
  demo?: DemoAccess;
}

function terms(p: Payment, expires = p.deadline): PaymentTerms {
  if (!p.destination || !expires) throw new Error("STALE");
  return { source: p.source, destination: p.destination, amount: BigInt(p.amount), expires };
}
function visible(p: Payment) {
  const {
    id,
    source,
    handle,
    xId,
    amount,
    destination,
    version,
    status,
    created,
    expires,
    hash,
    deadline,
  } = p;
  return {
    id,
    source,
    handle,
    xId,
    amount,
    destination,
    version,
    status,
    created,
    expires,
    hash,
    deadline,
  };
}
const known = new Set([
  "STALE",
  "BUSY",
  "EXPIRED",
  "CONFLICT",
  "NOT_FOUND",
  "NOT_ALLOWED",
  "FORBIDDEN",
  "SIGNATURE",
  "IDENTITY_CHANGED",
  "INSUFFICIENT_FUNDS",
  "INVALID",
  "NO_SESSION",
]);

export function registerPayments(app: FastifyInstance, options: PaymentOptions) {
  const { now, site, db, network, users, directory, demo } = options;
  const allowed = new Set(options.allowedHandles.map((h) => h.toLowerCase()));
  if (
    !users.size ||
    [...users].some(
      ([handle, xId]) =>
        !allowed.has(handle) || !/^\w{1,15}$/.test(handle) || !/^\d{1,20}$/.test(xId),
    ) ||
    new Set(users.values()).size !== users.size ||
    Boolean(demo) === Boolean(directory.oauth) ||
    (demo && new URL(site).hostname !== "127.0.0.1")
  )
    throw new Error("Invalid payment setup");

  const auth = new AuthStore(db, now);
  const store = new PaymentStore(db, now);
  const identity = new ReceivingIdentity(db, now, site, users, directory);
  const credentials = (request: FastifyRequest, fresh = true) => {
    const token =
      (request.headers.cookie ?? "")
        .split(/;\s*/)
        .find((c) => c.startsWith("peep_session="))
        ?.slice("peep_session=".length) ?? "";
    const session = auth.findSession(token, fresh);
    if (!session) throw new Error("NO_SESSION");
    if (options.pilotWallets && !options.pilotWallets.has(session.wallet))
      throw new Error("FORBIDDEN");
    return { token, wallet: session.wallet };
  };
  async function current(p: Payment) {
    const user = await identity.resolve(p.handle);
    if (p.xId !== user.xId) throw new Error("IDENTITY_CHANGED");
  }
  async function reconcile(p: Payment) {
    if (
      !p.hash ||
      !p.preparedAt ||
      !p.deadline ||
      !["prepared", "submitting", "unknown"].includes(p.status)
    )
      throw new Error("STALE");
    if (p.status === "prepared" && now() <= p.deadline) throw new Error("BUSY");
    const result = await network
      .status(p.hash, terms(p), p.preparedAt)
      .catch(() => "unknown" as const);
    store.settle(p.hash, result);
  }
  app.get("/payments/callback", async (request, reply) => {
    void reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
    try {
      const { wallet, token } = credentials(request);
      const { state, code, error } = z
        .object({
          state: z.string().length(43),
          code: z.string().min(1).max(2000).optional(),
          error: z.string().optional(),
        })
        .parse(request.query);
      if (!code || error !== undefined) {
        identity.deny(wallet, token, state);
        throw new Error("FORBIDDEN");
      }
      await identity.callback(wallet, token, state, code);
      if (!auth.findSession(token, true)) {
        identity.clear(wallet);
        throw new Error("NO_SESSION");
      }
      return await reply.redirect(site + "/payments?payment=proof");
    } catch {
      return reply.redirect(site + "/payments?payment=failed");
    }
  });

  let reset = 0,
    count = 0;
  app.post("/payments", { bodyLimit: 4096 }, async (request, reply) => {
    void reply.header("Cache-Control", "private, no-store");
    try {
      if (request.headers.origin !== site) throw new Error("FORBIDDEN");
      if (now() >= reset) {
        count = 0;
        reset = now() + 60;
      }
      if (++count > 120) throw new Error("BUSY");
      const parsed = input.safeParse(request.body);
      if (!parsed.success) throw new Error("INVALID");
      const b = parsed.data;
      const { wallet, token } = credentials(request, b.op !== "list" && b.op !== "reconcile");
      if (b.wallet !== wallet) throw new Error("NO_SESSION");
      const fresh = () => {
        if (auth.findSession(token, true)?.wallet !== wallet) throw new Error("NO_SESSION");
      };
      let focus: string | undefined;
      switch (b.op) {
        case "demo":
          if (!demo) throw new Error("FORBIDDEN");
          return { first: demo.register(wallet, b.role) };
        case "link":
          await network.checkWallet(wallet);
          fresh();
          return identity.start(wallet, token, demo?.identity(wallet));
        case "bind": {
          await network.checkWallet(wallet);
          fresh();
          const xId = identity.consume(wallet, token, b.nonce, b.signature);
          store.bind(xId, wallet);
          break;
        }
        case "unlink":
          identity.clear(wallet);
          store.unbind(wallet);
          break;
        case "list":
          break;
        case "create": {
          let amount: bigint;
          try {
            amount = parseAmount(b.decimal, 7);
          } catch {
            throw new Error("INVALID");
          }
          if (amount > (1n << 63n) - 1n) throw new Error("INVALID");
          const handle = b.handle.replace(/^@/, "").toLowerCase();
          const prior = store.previous(wallet, b.key);
          if (prior) {
            if (prior.handle !== handle || prior.amount !== String(amount))
              throw new Error("CONFLICT");
            focus = prior.id;
            break;
          }
          await network.checkWallet(wallet);
          const user = await identity.resolve(handle);
          fresh();
          focus = store.create({ ...user, key: b.key, source: wallet, amount: String(amount) }).id;
          break;
        }
        case "accept": {
          const p = store.get(b.id, wallet);
          if (store.byWallet(wallet)?.xId !== p.xId) throw new Error("FORBIDDEN");
          await current(p);
          await network.checkWallet(wallet);
          fresh();
          store.accept(b.id, wallet);
          break;
        }
        case "cancel":
          store.cancel(b.id, wallet);
          break;
        case "prepare": {
          const p = store.get(b.id, wallet);
          if (p.source !== wallet) throw new Error("FORBIDDEN");
          if (!["ready", "prepared"].includes(p.status)) throw new Error("STALE");
          await current(p);
          fresh();
          if (p.status === "prepared") {
            const saved = store.get(p.id, wallet);
            if (saved.status !== "prepared" || !saved.deadline || saved.deadline <= now())
              throw new Error("EXPIRED");
            return { draft: visible(saved), xdr: saved.xdr };
          }
          const deadline = Math.min(now() + 120, p.expires);
          const expected = terms(p, deadline);
          const xdr = await network.prepare(expected);
          const hash = verifyPayment(xdr, expected, false);
          fresh();
          return { draft: visible(store.prepare(p.id, wallet, xdr, hash, deadline)), xdr };
        }
        case "submit": {
          const p = store.get(b.id, wallet);
          if (p.source !== wallet || p.status !== "prepared" || !p.hash) throw new Error("STALE");
          try {
            if (verifyPayment(b.signed, terms(p), true) !== p.hash) throw new Error("SIGNATURE");
          } catch {
            throw new Error("SIGNATURE");
          }
          await current(p);
          fresh();
          const sending = store.submitting(p.id, wallet, p.hash);
          // Marked first. Even a lost response is reconciled by hash, never by submitting again.
          try {
            await network.send(b.signed);
          } catch {
            store.settle(p.hash, "unknown");
            break;
          }
          await reconcile(sending);
          break;
        }
        case "reconcile": {
          const p = store.get(b.id, wallet);
          if (p.source !== wallet) throw new Error("FORBIDDEN");
          await reconcile(p);
          break;
        }
      }
      if (auth.findSession(token)?.wallet !== wallet) throw new Error("NO_SESSION");
      const items = store.list(wallet).map(visible);
      if (focus) items.sort((a, b) => Number(b.id === focus) - Number(a.id === focus));
      return {
        wallet,
        xId: store.byWallet(wallet)?.xId ?? null,
        payments: items,
        balance: demo?.balance(wallet) ?? null,
      };
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      const error = known.has(code)
        ? code
        : code === "Insufficient spendable XLM"
          ? "INSUFFICIENT_FUNDS"
          : "UNAVAILABLE";
      const status =
        error === "NO_SESSION"
          ? 401
          : error === "FORBIDDEN"
            ? 403
            : error === "UNAVAILABLE"
              ? 503
              : error === "INVALID"
                ? 400
                : 409;
      return reply.code(status).send({ error });
    }
  });
}
