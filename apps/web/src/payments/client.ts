import { paymentConsent } from "@peep/shared";
import { verifyPayment } from "@peep/stellar";
import { z } from "zod";
import { liveLink } from "../app/link.ts";
import { varial } from "../app/wallet.ts";

export type Role = "Sol" | "Luna" | "Nico";
const units = z.string().regex(/^\d+$/);
const id = z.string().regex(/^\d{1,20}$/);
const payment = z.object({
  id: z.string().regex(/^[a-f0-9]{32}$/),
  source: z.string(),
  handle: z.string(),
  xId: id,
  amount: units,
  destination: z.string().nullable(),
  version: z.int().nullable(),
  status: z.enum([
    "invited",
    "ready",
    "prepared",
    "submitting",
    "unknown",
    "confirmed",
    "failed",
    "cancelled",
    "expired",
  ]),
  created: z.int(),
  expires: z.int(),
  hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  deadline: z.int().nullable(),
});
const account = z.object({
  wallet: z.string(),
  xId: id.nullable(),
  payments: z.array(payment),
  balance: units.nullable(),
});
export type Payment = z.infer<typeof payment>;
export type Account = z.infer<typeof account>;

interface Signer {
  address: string;
  signMessage: (message: string) => Promise<string>;
  sign: (xdr: string) => Promise<string>;
}
const demo = import.meta.env.VITE_PAYMENTS === "demo";
let active: Signer | undefined;
function signer() {
  if (!active) throw new Error("NO_SESSION");
  return active;
}

async function call(op: string, body: object = {}): Promise<unknown> {
  const response = await fetch("/api/payments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, op, wallet: signer().address }),
    signal: AbortSignal.timeout(25000),
    cache: "no-store",
  }).catch(() => null);
  if (!response) throw new Error("NETWORK");
  const result: unknown = await response.json();
  if (!response.ok) throw new Error(z.object({ error: z.string() }).parse(result).error);
  return result;
}

async function state(op = "list", body: object = {}) {
  const result = account.parse(await call(op, body));
  if (result.wallet !== signer().address) throw new Error("NO_SESSION");
  return result;
}

async function link() {
  const result = z
    .union([
      z.object({ url: z.url({ protocol: /^https$/, hostname: /^x\.com$/ }) }),
      z.object({
        nonce: z.string().regex(/^[\w-]{43}$/),
        xId: id,
        handle: z.string().regex(/^\w{1,15}$/),
        expires: z.int(),
      }),
    ])
    .parse(await call("link"));
  if ("url" in result) {
    if (demo) throw new Error("FORBIDDEN");
    window.location.assign(result.url);
    return new Promise<Account>(() => {
      /* The OAuth callback opens a new page. */
    });
  }
  const { nonce, xId, handle, expires } = result;
  const wallet = signer();
  const message = paymentConsent(
    window.location.origin,
    wallet.address,
    xId,
    handle,
    nonce,
    expires,
  );
  const signature = await wallet.signMessage(message);
  return state("bind", { nonce, signature });
}

async function login(wallet: Signer, role: Role) {
  active = undefined;
  await liveLink.signIn(wallet.address, wallet.signMessage);
  active = wallet;
  if (demo) {
    const { first } = z.object({ first: z.boolean() }).parse(await call("demo", { role }));
    if (first && role === "Luna") await link();
  }
}

async function connect(role: Role, bootstrapLuna = true) {
  if (demo) {
    const { demoWallet } = await import("./demoWallet.ts");
    // Bootstrap the registered recipient with her own demo key, never a backend seed.
    if (bootstrapLuna && !active && role !== "Luna") await login(await demoWallet("Luna"), "Luna");
    await login(await demoWallet(role), role);
  } else {
    const address = await varial.connect();
    const wallet = {
      address,
      sign: (xdr: string) => varial.sign(xdr, address),
      signMessage: (msg: string) => varial.signMessage(msg, address),
    };
    const returned = new URLSearchParams(location.search).get("payment") === "proof";
    if (returned && (await liveLink.session())?.wallet === address) {
      active = wallet;
      history.replaceState(null, "", location.pathname);
    } else await login(wallet, role);
  }
  return state();
}

async function pay(accepted: Payment) {
  const wallet = signer();
  if (
    accepted.source !== wallet.address ||
    !accepted.destination ||
    !["ready", "prepared"].includes(accepted.status)
  )
    throw new Error("STALE");
  const { draft, xdr } = z
    .object({ draft: payment, xdr: z.string().max(1024) })
    .parse(await call("prepare", { id: accepted.id }));
  const now = Math.floor(Date.now() / 1000);
  if (
    draft.id !== accepted.id ||
    draft.source !== accepted.source ||
    draft.destination !== accepted.destination ||
    draft.xId !== accepted.xId ||
    draft.handle !== accepted.handle ||
    draft.version !== accepted.version ||
    draft.amount !== accepted.amount ||
    draft.status !== "prepared" ||
    draft.deadline === null ||
    draft.deadline <= now ||
    draft.deadline > now + 150 ||
    draft.deadline > accepted.expires ||
    (accepted.hash !== null && draft.hash !== accepted.hash)
  )
    throw new Error("STALE");
  const terms = {
    source: wallet.address,
    destination: accepted.destination,
    amount: BigInt(accepted.amount),
    expires: draft.deadline,
  };
  if (verifyPayment(xdr, terms, false) !== draft.hash) throw new Error("SIGNATURE");
  const signed = await wallet.sign(xdr);
  if (signer() !== wallet || verifyPayment(signed, terms, true) !== draft.hash)
    throw new Error("SIGNATURE");
  try {
    return await state("submit", { id: draft.id, signed });
  } catch (e) {
    if (e instanceof Error && e.message === "NETWORK") throw new Error("UNKNOWN");
    throw e;
  }
}

export const client = {
  demo,
  connect,
  link,
  pay,
  refresh: () => state(),
  unlink: () => state("unlink"),
  create: (handle: string, decimal: string, key: string) =>
    state("create", { handle, decimal, key }),
  accept: (id: string) => state("accept", { id }),
  cancel: (id: string) => state("cancel", { id }),
  reconcile: (id: string) => state("reconcile", { id }),
};
