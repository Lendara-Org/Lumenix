// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://127.0.0.1:5193/escrow"}
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { escrowConsent, type Trial } from "@peep/shared";
import EscrowPage from "./EscrowPage.tsx";
import { client } from "./client.ts";
import { demoWallet } from "./demoWallet.ts";

vi.mock("./client.ts", () => ({
  client: { demo: true, connect: vi.fn(), refresh: vi.fn(), link: vi.fn() },
}));
vi.mock("./demoWallet.ts", () => ({ demoWallet: vi.fn() }));
const sol = "G" + "A".repeat(55),
  nico = "G" + "B".repeat(55);
const start: Trial = {
  source: sol,
  verifier: "G" + "C".repeat(55),
  verifierVersion: 1,
  next: "create",
  revision: "a".repeat(64),
  contract: "C" + "B".repeat(55),
  amount: "0",
  invite: null,
  receiver: null,
  version: null,
  expires: 1900000000,
  report: null,
};
const reserved = {
  ...start,
  next: "accept",
  amount: "20000000",
  invite: "e".repeat(64),
  report: {
    asset: "C" + "D".repeat(55),
    sender: "180000000",
    held: "20000000",
    fee: "0",
    net: "0",
    receiver: null,
    milestones: 0,
    approved: 0,
    released: false,
    blocked: [],
    time: 1800000000,
  },
} satisfies Trial;
const signMessage = vi.fn().mockResolvedValue("signed");
const send = vi.fn();
const respond = (view: Trial) => send.mockResolvedValueOnce(Response.json(view));
async function click(name: string | RegExp) {
  fireEvent.click(await screen.findByRole("button", { name }));
}
function profile(wallet: string) {
  vi.mocked(demoWallet).mockResolvedValue({ address: wallet, sign: vi.fn(), signMessage });
  vi.mocked(client.connect).mockResolvedValue({ wallet, xId: null, balance: "0", payments: [] });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", send);
  profile(sol);
  history.replaceState(null, "", "/escrow");
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

it("validates before signing, binds seven decimals and never retries a lost response", async () => {
  respond(start);
  render(<EscrowPage />);
  await click("Start as Sol");
  const input = await screen.findByLabelText(/Amount/);
  fireEvent.change(input, { target: { value: "20.0000001" } });
  await click("Create escrow");
  await screen.findByRole("alert");
  expect(signMessage).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "1,2345678" } });
  send.mockRejectedValueOnce(new Error("offline"));
  await click("Create escrow");
  await screen.findByText("Back to Sol");
  expect(signMessage).toHaveBeenCalledExactlyOnceWith(
    escrowConsent(location.origin, sol, start, "create", "12345678", null),
  );
  expect(send).toHaveBeenCalledTimes(2);
});
it("leaves funds held after expiry and offers only a demo reset", async () => {
  respond(reserved);
  respond({
    ...reserved,
    invite: null,
    next: "reset",
    report: { ...reserved.report, blocked: [25, 5] },
  });
  render(<EscrowPage />);
  await click("Start as Sol");
  await click(/test refund/);
  await screen.findByText("Refund blocked");
  expect(screen.getByTestId("held").textContent).toBe("2 AAA");
  expect(screen.getByRole("button", { name: "Reset demo" })).toBeTruthy();
  expect(screen.queryByText(/Continue as/)).toBeNull();
});
it("does not accept a private invitation for a different identity", async () => {
  history.replaceState(null, "", "/escrow#" + reserved.invite);
  profile(nico);
  vi.mocked(client.refresh).mockResolvedValue({
    wallet: nico,
    xId: "303",
    balance: "0",
    payments: [],
  });
  respond({ ...reserved, invite: null });
  render(<EscrowPage />);
  await click("Open invitation as Nico");
  await click("Link wallet and accept");
  await screen.findByRole("alert");
  expect(location.hash).toBe("");
  expect(signMessage).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledOnce();
});
