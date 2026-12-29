import { paymentConsent, walletChallenge } from "@peep/shared";
import { buildPayment, TESTNET, verifyPayment } from "@peep/stellar";
import { Keypair, Transaction } from "@stellar/stellar-sdk";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Wallet } from "../app/wallet.ts";
import { client, type Account, type Payment } from "./client.ts";

const varial = vi.hoisted(() => {
  vi.stubEnv("VITE_PAYMENTS", "testnet");
  return {
    connect: vi.fn<Wallet["connect"]>(),
    sign: vi.fn<Wallet["sign"]>(),
    signMessage: vi.fn<Wallet["signMessage"]>(),
  };
});
vi.mock("../app/wallet.ts", () => ({ varial }));
afterAll(() => {
  vi.unstubAllEnvs();
});

// The transport and wallet prompts are local doubles. Both XDR and signatures are real.
const api = vi.fn<typeof fetch>();
const assign = vi.fn();
const site = "http://127.0.0.1:5173";
const now = 1_800_000_000;
const sender = Keypair.random();
const recipient = Keypair.random();
const source = sender.publicKey();
const destination = recipient.publicKey();
const terms = { source, destination, amount: 20_000_001n, expires: now + 120 };
const xdr = buildPayment(terms, "10");
const hash = verifyPayment(xdr, terms, false);
const ready: Payment = {
  id: "a".repeat(32),
  handle: "luna_demo",
  xId: "101",
  source,
  destination,
  amount: String(terms.amount),
  version: 1,
  status: "ready",
  created: now,
  expires: now + 604800,
  deadline: null,
  hash: null,
};
const draft: Payment = { ...ready, status: "prepared", deadline: terms.expires, hash };
const account: Account = { wallet: source, xId: null, balance: null, payments: [ready] };
const paid: Account = { ...account, payments: [{ ...draft, status: "confirmed" }] };

function sign(text: string, key = sender) {
  const tx = new Transaction(text, TESTNET.passphrase);
  tx.sign(key);
  return tx.toXdr();
}

function reply(data: unknown) {
  api.mockResolvedValueOnce(Response.json(data));
}

function messages() {
  return api.mock.calls
    .filter(([path]) => path === "/api/payments")
    .map(([, init]) => {
      if (typeof init?.body !== "string") throw new Error("Missing request body");
      return JSON.parse(init.body) as unknown;
    });
}

async function login() {
  const message = walletChallenge(source, site, "login", now + 60);
  reply({ nonce: "login", message });
  reply({ ok: true });
  reply(account);
  expect(await client.connect("Sol")).toEqual(account);
  expect(varial.signMessage).toHaveBeenCalledWith(message, source);
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(now * 1000);
  const location = { origin: site, search: "", assign };
  vi.stubGlobal("location", location);
  vi.stubGlobal("window", { location });
  vi.stubGlobal("fetch", api);
  varial.connect.mockResolvedValue(source);
  varial.signMessage.mockImplementation((text) =>
    Promise.resolve(Buffer.from(sender.signMessage(text)).toString("base64")),
  );
  varial.sign.mockImplementation((text) => Promise.resolve(sign(text)));
  await login();
  api.mockClear();
  varial.signMessage.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("checks the prepared hash, gets one Testnet signature and submits only that envelope", async () => {
  reply({ draft, xdr });
  reply(paid);
  expect(await client.pay(ready)).toEqual(paid);
  expect(varial.sign).toHaveBeenCalledExactlyOnceWith(xdr, source);
  expect(messages()).toEqual([
    { op: "prepare", wallet: source, id: ready.id },
    { op: "submit", wallet: source, id: ready.id, signed: sign(xdr) },
  ]);
  expect(
    api.mock.calls.every(
      ([path, options]) =>
        path === "/api/payments" && options?.method === "POST" && options.cache === "no-store",
    ),
  ).toBe(true);
});

it.each([
  { source: destination },
  { destination: null },
  { status: "invited" },
  { status: "unknown" },
  { status: "submitting" },
  { status: "confirmed" },
  { status: "expired" },
  { status: "cancelled" },
  { status: "failed" },
] satisfies Partial<Payment>[])(
  "refuses an ineligible payment before preparing %#",
  async (change) => {
    await expect(client.pay({ ...ready, ...change })).rejects.toThrow("STALE");
    expect(api).not.toHaveBeenCalled();
    expect(varial.sign).not.toHaveBeenCalled();
  },
);

it.each([
  { id: "b".repeat(32) },
  { source: destination },
  { destination: source },
  { xId: "202" },
  { handle: "nico_demo" },
  { version: 2 },
  { amount: "20000000" },
  { status: "ready" },
  { deadline: null },
  { deadline: now },
  { deadline: now + 151 },
  { hash: "b".repeat(64) },
  { hash: null },
] satisfies Partial<Payment>[])("rejects changed draft terms before signing %#", async (change) => {
  reply({ draft: { ...draft, ...change }, xdr });
  await expect(client.pay(ready)).rejects.toThrow();
  expect(varial.sign).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledTimes(1);
});

it("rejects a different valid sequence when resuming a saved payment", async () => {
  const replacement = buildPayment(terms, "11");
  reply({ draft: { ...draft, hash: verifyPayment(replacement, terms, false) }, xdr: replacement });
  await expect(client.pay(draft)).rejects.toThrow("STALE");
  expect(varial.sign).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledTimes(1);
});

it("rejects an envelope extending past the request expiration", async () => {
  reply({ draft, xdr });
  await expect(client.pay({ ...ready, expires: now + 60 })).rejects.toThrow("STALE");
  expect(varial.sign).not.toHaveBeenCalled();
});

it("checks the actual XDR even if the API gives a matching hash for a different amount", async () => {
  const other = { ...terms, amount: 1n };
  const changed = buildPayment(other, "10");
  reply({ draft: { ...draft, hash: verifyPayment(changed, other, false) }, xdr: changed });
  await expect(client.pay(ready)).rejects.toThrow();
  expect(varial.sign).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledTimes(1);
});

it.each([
  ["unsigned", xdr],
  ["wrong signer", sign(xdr, recipient)],
  ["different sequence", sign(buildPayment(terms, "11"))],
  ["invalid XDR", "invalid"],
])("never submits a wallet response with %s", async (_case, signed) => {
  reply({ draft, xdr });
  varial.sign.mockResolvedValueOnce(signed);
  await expect(client.pay(ready)).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(1);
});

it("does not submit a rejected signature", async () => {
  reply({ draft, xdr });
  varial.sign.mockRejectedValueOnce(new Error("declined"));
  await expect(client.pay(ready)).rejects.toThrow("declined");
  expect(api).toHaveBeenCalledTimes(1);
});

it("rejects a session replacement while a signature is pending", async () => {
  reply({ draft, xdr });
  varial.sign.mockImplementationOnce(async (text) => {
    await login();
    return sign(text);
  });
  await expect(client.pay(ready)).rejects.toThrow("SIGNATURE");
  expect(messages()).toEqual([
    { op: "prepare", id: ready.id, wallet: source },
    { op: "list", wallet: source },
  ]);
});

it("reports a lost submit response as unknown and reconciles without another submission", async () => {
  reply({ draft, xdr });
  api.mockRejectedValueOnce(new Error("offline"));
  await expect(client.pay(ready)).rejects.toThrow("UNKNOWN");
  expect(api).toHaveBeenCalledTimes(2);
  reply(paid);
  expect(await client.reconcile(ready.id)).toEqual(paid);
  expect(api).toHaveBeenCalledTimes(3);
  expect(messages().at(-1)).toEqual({ op: "reconcile", id: ready.id, wallet: source });
  expect(varial.sign).toHaveBeenCalledTimes(1);
});

it("distinguishes a preparation failure from a lost submit response", async () => {
  api.mockRejectedValueOnce(new Error("offline"));
  await expect(client.pay(ready)).rejects.toThrow("NETWORK");
  expect(varial.sign).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledTimes(1);
});

it("rejects a wallet mismatch and propagates authorization errors", async () => {
  reply({ ...account, wallet: destination });
  await expect(client.refresh()).rejects.toThrow("NO_SESSION");
  api.mockResolvedValueOnce(Response.json({ error: "FORBIDDEN" }, { status: 403 }));
  await expect(client.accept(ready.id)).rejects.toThrow("FORBIDDEN");
});

it("signs separate, explicit consent to receive payments without signing a transaction", async () => {
  const nonce = "a".repeat(43);
  const expires = now + 60;
  reply({ nonce, xId: "303", handle: "sol_demo", expires });
  reply({ ...account, xId: "303" });
  await client.link();
  const message = paymentConsent(site, source, "303", "sol_demo", nonce, expires);
  expect(varial.signMessage).toHaveBeenCalledExactlyOnceWith(message, source);
  expect(varial.sign).not.toHaveBeenCalled();
  expect(messages()).toEqual([
    { op: "link", wallet: source },
    {
      op: "bind",
      wallet: source,
      nonce,
      signature: Buffer.from(sender.signMessage(message)).toString("base64"),
    },
  ]);
});

it("blocks OAuth redirects outside X", async () => {
  reply({ url: "https://x.com.invalid/oauth" });
  await expect(client.link()).rejects.toThrow();
  expect(assign).not.toHaveBeenCalled();
  expect(varial.signMessage).not.toHaveBeenCalled();
});
