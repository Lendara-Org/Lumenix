import { Asset, Networks, StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { TESTNET } from "./index.ts";

const { aquarius, assets, passphrase } = TESTNET;

describe("TESTNET", () => {
  it("uses the testnet passphrase", () => {
    expect(passphrase).toBe(Networks.TESTNET);
  });

  it("lists well-formed Aquarius contract ids", () => {
    expect(StrKey.isValidContract(aquarius.router)).toBe(true);
    expect(StrKey.isValidContract(aquarius.pool)).toBe(true);
    expect(StrKey.isValidContract(aquarius.usdcPool)).toBe(true);
  });

  it("lists the contract each asset derives to on testnet", () => {
    expect(assets.XLM.contract).toBe(Asset.native().contractId(passphrase));
    expect(assets.AQUA.contract).toBe(new Asset("AQUA", assets.AQUA.issuer).contractId(passphrase));
    expect(assets.USDC.contract).toBe(new Asset("USDC", assets.USDC.issuer).contractId(passphrase));
  });
});
