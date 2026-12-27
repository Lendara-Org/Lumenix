import { afterEach, expect, it, vi } from "vitest";
import { linkResult, liveLink } from "./link.ts";

const api = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", api);
afterEach(() => {
  api.mockReset();
});

it("signs the message of the API and sends back only the signature", async () => {
  api.mockResolvedValueOnce(Response.json({ nonce: "n", message: "prove it" }));
  api.mockResolvedValueOnce(Response.json({ ok: true }));
  await liveLink.signIn("GOWNER", (message) => Promise.resolve(`signed ${message}`));
  expect(api.mock.calls.map(([url, init]) => [url, init?.body])).toEqual([
    ["/api/auth/challenge", '{"address":"GOWNER"}'],
    ["/api/auth/verify", '{"nonce":"n","signature":"signed prove it"}'],
  ]);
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
