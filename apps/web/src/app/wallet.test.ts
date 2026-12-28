import { TESTNET } from "@peep/stellar";
import * as sdk from "@stellar/varial-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { varial } from "./wallet.ts";

vi.mock("@stellar/varial-sdk", () => ({
  getAddress: vi.fn(),
  getNetwork: vi.fn(),
  isAllowed: vi.fn(),
  isConnected: vi.fn(),
  requestAccess: vi.fn(),
  signMessage: vi.fn(),
  signTransaction: vi.fn(),
}));

const declined = { code: -4, message: "no" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(sdk.isConnected).mockResolvedValue({ isConnected: true });
  vi.mocked(sdk.isAllowed).mockResolvedValue({ isAllowed: true });
  vi.mocked(sdk.getAddress).mockResolvedValue({ address: "GABC" });
  vi.mocked(sdk.requestAccess).mockResolvedValue({ address: "GABC" });
  vi.mocked(sdk.getNetwork).mockResolvedValue({
    network: "TESTNET",
    networkPassphrase: TESTNET.passphrase,
  });
  vi.mocked(sdk.signTransaction).mockResolvedValue({ signedTxXdr: "AA", signerAddress: "GABC" });
});

describe("varial", () => {
  it("connects, restores and signs on testnet", async () => {
    await expect(varial.connect()).resolves.toBe("GABC");
    await expect(varial.restore()).resolves.toBe("GABC");
    await expect(varial.sign("xdr", "GABC")).resolves.toBe("AA");
    expect(sdk.signTransaction).toHaveBeenCalledWith("xdr", {
      networkPassphrase: TESTNET.passphrase,
      address: "GABC",
    });
  });

  it("signs a message, and refuses what it cannot read", async () => {
    const answer = { signerAddress: "GABC" };
    vi.mocked(sdk.signMessage).mockResolvedValueOnce({ ...answer, signedMessage: "c2ln" });
    await expect(varial.signMessage("code", "GABC")).resolves.toBe("c2ln");
    vi.mocked(sdk.signMessage).mockResolvedValueOnce({ ...answer, signedMessage: null });
    await expect(varial.signMessage("code", "GABC")).rejects.toMatchObject({ kind: "failed" });
    vi.mocked(sdk.getNetwork).mockResolvedValue({ network: "PUBLIC", networkPassphrase: "main" });
    await expect(varial.signMessage("code", "GABC")).rejects.toMatchObject({ kind: "network" });
  });

  it("explains a missing wallet", async () => {
    vi.mocked(sdk.isConnected).mockResolvedValue({ isConnected: false });
    await expect(varial.connect()).rejects.toMatchObject({ kind: "missing" });
    await expect(varial.restore()).resolves.toBeNull();
  });

  it("never signs on another network", async () => {
    vi.mocked(sdk.signTransaction).mockClear();
    vi.mocked(sdk.getNetwork).mockResolvedValue({ network: "PUBLIC", networkPassphrase: "main" });
    await expect(varial.connect()).rejects.toMatchObject({ kind: "network" });
    await expect(varial.sign("xdr", "GABC")).rejects.toMatchObject({ kind: "network" });
    expect(sdk.signTransaction).not.toHaveBeenCalled();
  });

  it("tells a refusal from a failure", async () => {
    vi.mocked(sdk.requestAccess).mockResolvedValue({ address: "", error: declined });
    await expect(varial.connect()).rejects.toMatchObject({ kind: "declined" });
    vi.mocked(sdk.requestAccess).mockResolvedValue({ address: "" });
    await expect(varial.connect()).rejects.toMatchObject({ kind: "failed" });
    vi.mocked(sdk.signTransaction).mockResolvedValue({ signedTxXdr: "", signerAddress: "" });
    await expect(varial.sign("xdr", "GABC")).rejects.toMatchObject({ kind: "failed" });
    vi.mocked(sdk.isAllowed).mockResolvedValue({ isAllowed: false });
    await expect(varial.restore()).resolves.toBeNull();
  });
});

it("refuses a signature by another wallet", async () => {
  vi.mocked(sdk.getAddress).mockResolvedValue({ address: "GOTHER" });
  await expect(varial.sign("xdr", "GOTHER")).rejects.toMatchObject({ kind: "failed" });
  vi.mocked(sdk.signMessage).mockResolvedValueOnce({
    signerAddress: "GABC",
    signedMessage: "c2ln",
  });
  await expect(varial.signMessage("code", "GOTHER")).rejects.toMatchObject({ kind: "failed" });
});

it("normalizes the Varial binary message response for the verification endpoint", async () => {
  vi.mocked(sdk.signMessage).mockResolvedValueOnce({
    signerAddress: "GABC",
    signedMessage: Buffer.alloc(64, 1),
  });
  await expect(varial.signMessage("code", "GABC")).resolves.toBe(
    Buffer.alloc(64, 1).toString("base64"),
  );
});
it("stops before asking a different active wallet to sign", async () => {
  vi.mocked(sdk.signTransaction).mockClear();
  await expect(varial.sign("xdr", "GOTHER")).rejects.toMatchObject({ kind: "failed" });
  expect(sdk.signTransaction).not.toHaveBeenCalled();
});
