import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

describe("loadConfig", () => {
  it("defaults to testnet", () => {
    expect(loadConfig({})).toEqual({
      NETWORK: "testnet",
      STELLAR_RPC_URL: "https://soroban-testnet.stellar.org",
      PORT: 3001,
    });
  });

  it("refuses mainnet", () => {
    expect(() => loadConfig({ NETWORK: "mainnet" })).toThrow("NETWORK");
  });

  it.each([{ PORT: "0" }, { PORT: "abc" }, { STELLAR_RPC_URL: "not a url" }])(
    "refuses %j",
    (env) => {
      expect(() => loadConfig(env)).toThrow("Invalid environment");
    },
  );
});
