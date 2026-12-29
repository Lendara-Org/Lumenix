import { buildPayment, TESTNET, verifyPayment } from "@peep/stellar";
import { Keypair, Networks, Transaction } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoWallet } from "./demoWallet.ts";

/** Only IndexedDB is simulated. Node's Web Crypto generates and signs with real keys. */
function storage() {
  const entries = new Map<string, CryptoKeyPair>();
  const db = {
    close: vi.fn(),
    createObjectStore: vi.fn(),
    transaction() {
      const tx = {
        oncomplete: vi.fn(),
        objectStore: () => ({
          get(role: string) {
            const request = { result: structuredClone(entries.get(role)), onsuccess: vi.fn() };
            queueMicrotask(() => {
              request.onsuccess();
              tx.oncomplete();
            });
            return request;
          },
          add(pair: CryptoKeyPair, role: string) {
            entries.set(role, structuredClone(pair));
          },
        }),
      };
      return tx;
    },
  };
  vi.stubGlobal("indexedDB", {
    open() {
      const request = { result: db, onupgradeneeded: vi.fn(), onsuccess: vi.fn() };
      queueMicrotask(() => {
        if (!entries.size) request.onupgradeneeded();
        request.onsuccess();
      });
      return request;
    },
  });
  return entries;
}

describe("local demo wallets", () => {
  beforeEach(() => {
    vi.stubGlobal("location", { hostname: "127.0.0.1" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("persists independent non-extractable private keys by role", async () => {
    const entries = storage();
    const sol = await demoWallet("Sol");
    const luna = await demoWallet("Luna");
    const nico = await demoWallet("Nico");
    expect(new Set([sol.address, luna.address, nico.address]).size).toBe(3);
    expect((await demoWallet("Sol")).address).toBe(sol.address);
    for (const { privateKey } of entries.values()) {
      expect(privateKey.extractable).toBe(false);
      expect(privateKey.type).toBe("private");
      expect(privateKey.algorithm.name).toBe("Ed25519");
    }
    expect(Object.keys(sol).sort()).toEqual(["address", "sign", "signMessage"]);
  });

  it("signs UTF-8 SEP-53 messages for the selected role", async () => {
    storage();
    const { address, signMessage } = await demoWallet("Luna");
    const message = "Peep: sesión de prueba\nLuna";
    const signature = Buffer.from(await signMessage(message), "base64");
    const key = Keypair.fromPublicKey(address);
    expect(key.verifyMessage(message, signature)).toBe(true);
    expect(key.verifyMessage(message + "!", signature)).toBe(false);
    await expect(signMessage("")).rejects.toThrow();
  });

  it("signs a canonical, current payment only on Stellar Testnet", async () => {
    storage();
    const sol = await demoWallet("Sol");
    const luna = await demoWallet("Luna");
    const terms = {
      source: sol.address,
      destination: luna.address,
      amount: 100_000_001n,
      expires: Math.floor(Date.now() / 1000) + 120,
    };
    const draft = buildPayment(terms, "123");
    const signed = await sol.sign(draft);
    expect(verifyPayment(signed, terms, true)).toBe(verifyPayment(draft, terms, false));
    const publicNet = new Transaction(signed, Networks.PUBLIC);
    const signature = publicNet.signatures[0];
    expect(
      signature && Keypair.fromPublicKey(sol.address).verify(publicNet.hash(), signature.signature),
    ).toBe(false);
    await expect(luna.sign(draft)).rejects.toThrow();
    await expect(sol.sign(signed)).rejects.toThrow();
    await expect(
      sol.sign(buildPayment({ ...terms, expires: terms.expires - 121 }, "123")),
    ).rejects.toThrow();
    await expect(
      sol.sign(buildPayment({ ...terms, expires: terms.expires + 500 }, "123")),
    ).rejects.toThrow();
    await expect(sol.sign("malformed")).rejects.toThrow();
    expect(new Transaction(signed, TESTNET.passphrase).source).toBe(sol.address);
  });

  it("rejects unknown roles and non-loopback hosts, including after initialization", async () => {
    storage();
    await expect(demoWallet("Admin")).rejects.toThrow("INVALID");
    const sol = await demoWallet("Sol");
    for (const hostname of ["localhost", "127.0.0.1.example.org", "peep-trade.vercel.app"]) {
      vi.stubGlobal("location", { hostname });
      await expect(demoWallet("Sol")).rejects.toThrow("FORBIDDEN");
      await expect(sol.signMessage("test")).rejects.toThrow("FORBIDDEN");
    }
  });
});
