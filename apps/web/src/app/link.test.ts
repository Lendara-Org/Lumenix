import { afterEach, expect, it, vi } from "vitest";
import { linkResult, liveLink } from "./link.ts";

const api = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", api);
afterEach(() => {
  api.mockReset();
});

it("signs the message of the API and sends back only the signature", async () => {
  vi.stubGlobal("window", { location: { origin: "http://127.0.0.1:5173" } });
  const message = [
    "Peep: prove that this wallet is yours.",
    "This signature moves no funds.",
    "",
    "Site: http://127.0.0.1:5173",
    "Network: Stellar testnet",
    "Wallet: GOWNER",
    "Code: n",
    "Expires: " + new Date(Date.now() + 60000).toISOString(),
  ].join("\n");
  api.mockResolvedValueOnce(Response.json({ nonce: "n", message }));
  api.mockResolvedValueOnce(Response.json({ ok: true }));
  await liveLink.signIn("GOWNER", (message) => Promise.resolve(`signed ${message}`));
  expect(api.mock.calls.map(([url, init]) => [url, init?.body])).toEqual([
    ["/api/auth/challenge", '{"address":"GOWNER"}'],
    ["/api/auth/verify", JSON.stringify({ nonce: "n", signature: "signed " + message })],
  ]);
  api.mockResolvedValueOnce(Response.json({ nonce: "n", message }));
  const sign = vi.fn();
  await expect(liveLink.signIn("ANOTHER", sign)).rejects.toThrow();
  expect(sign).not.toHaveBeenCalled();
});
it("goes only to x.com", async () => {
  api.mockResolvedValueOnce(Response.json({ url: "https://x.com/i/oauth2/authorize?a=1" }));
  await expect(liveLink.start()).resolves.toContain("https://x.com/");
  api.mockResolvedValueOnce(Response.json({ url: "https://evil.example/" }));
  await expect(liveLink.start()).rejects.toThrow();
});

it("works without the API", async () => {
  api.mockRejectedValue(new Error("offline"));
  await expect(liveLink.session()).resolves.toBeNull();
  await expect(liveLink.unlink()).rejects.toMatchObject({ kind: "failed" });
});

it("reads the session", async () => {
  const session = { wallet: "GOWNER", xHandle: "ana_dev" };
  api.mockResolvedValueOnce(Response.json({ session }));
  await expect(liveLink.session()).resolves.toEqual(session);
});

it.each([
  ["", null],
  ["?x=linked", null],
  ["?x=taken", "taken"],
  ["?x=declined", "declined"],
  ["?x=not_allowed", "not_allowed"],
  ["?x=<b>", "failed"],
])("reads the result of X from %s", (search, expected) => {
  expect(linkResult(search)).toBe(expected);
});
