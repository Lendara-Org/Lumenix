import { Keypair } from "@stellar/stellar-sdk";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

describe("loadConfig", () => {
  it("defaults to testnet", () => {
    expect(loadConfig({})).toEqual({
      NETWORK: "testnet",
      STELLAR_RPC_URL: "https://soroban-testnet.stellar.org",
      PORT: 3001,
      PUBLIC_APP_URL: "http://127.0.0.1:5173",
      DATABASE_PATH: resolve(import.meta.dirname, "../../../data/peep.db"),
      X_ALLOWED_HANDLES: [],
      X_BOT_HANDLE: "Peep_Trade",
      X_BOT_LIVE: false,
      WORKER_ENABLED: false,
      X_LINK_ENABLED: false,
      X_DAILY_MENTIONS: 100,
      X_POLL_SECONDS: 15,
      MAX_SLIPPAGE_BPS: 100,
      ORDER_TTL_SECONDS: 300,
    });
  });

  it("treats an empty value as not set", () => {
    expect(loadConfig({ OPERATOR_SECRET_KEY: "", PORT: "" })).toEqual(loadConfig({}));
  });

  it("refuses a bad operator key without repeating it", () => {
    const load = () => loadConfig({ OPERATOR_SECRET_KEY: "SNOTAKEY" });
    expect(load).toThrow("OPERATOR_SECRET_KEY");
    expect(load).not.toThrow("SNOTAKEY");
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

it("starts the bot only with everything it needs", () => {
  expect(() => loadConfig({ X_BOT_LIVE: "true" })).toThrow("X_ALLOWED_HANDLES");
  const handles = (list: string) => loadConfig({ X_ALLOWED_HANDLES: list }).X_ALLOWED_HANDLES;
  expect(handles(" @ana_dev, bea ,")).toEqual(["ana_dev", "bea"]);
  expect(() => handles("ana OR from:anyone")).toThrow("X_ALLOWED_HANDLES");
  expect(loadConfig({ X_BOT_LIVE: "false" }).X_BOT_LIVE).toBe(false);
});

it("keeps the operator inert and linking disabled until explicitly enabled", () => {
  const c = loadConfig({});
  expect(c.WORKER_ENABLED).toBe(false);
  expect(c.X_LINK_ENABLED).toBe(false);
  expect(() => loadConfig({ WORKER_ENABLED: "true" })).toThrow();
  expect(() => loadConfig({ STELLAR_RPC_URL: "http://rpc.invalid" })).toThrow();
});

it("permits a receipt worker without running X and refuses incomplete trial settings", () => {
  const c = loadConfig({ WORKER_ENABLED: "true", OPERATOR_SECRET_KEY: Keypair.random().secret() });
  expect(c.X_BOT_LIVE).toBe(false);
  expect(() => loadConfig({ X_TRIAL_UNTIL: "1" })).toThrow();
  expect(() => loadConfig({ X_TRIAL_WALLET: Keypair.random().publicKey() })).toThrow();
});
