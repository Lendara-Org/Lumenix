// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PaymentPage from "./PaymentPage.tsx";
import { LanguageProvider } from "../i18n/language.tsx";
import { client, type Payment, type Account } from "./client.ts";

vi.mock("./client.ts", () => ({
  client: {
    demo: true,
    connect: vi.fn(),
    create: vi.fn(),
    link: vi.fn(),
    unlink: vi.fn(),
    pay: vi.fn(),
    accept: vi.fn(),
    cancel: vi.fn(),
    refresh: vi.fn(),
    reconcile: vi.fn(),
  },
}));
const sol = "G" + "A".repeat(55);
const luna = "G" + "B".repeat(55);
const nico = "G" + "C".repeat(55);
const direct: Payment = {
  id: "a".repeat(32),
  source: sol,
  handle: "luna_demo",
  xId: "101",
  destination: luna,
  status: "ready",
  amount: "20000000",
  version: 1,
  created: 1,
  expires: 4_000_000_000,
  hash: null,
  deadline: null,
};
const invite: Payment = {
  ...direct,
  handle: "nico_demo",
  xId: "202",
  destination: null,
  version: null,
  status: "invited",
};
function account(payments: Payment[] = [], wallet = sol, xId: string | null = null): Account {
  return { wallet, xId, balance: "200000000", payments };
}
function button(name: string | RegExp) {
  return screen.getByRole("button", { name });
}
async function click(name: string | RegExp) {
  fireEvent.click(await screen.findByRole("button", { name }));
}
function start(...sessions: Account[]) {
  for (const session of sessions) vi.mocked(client.connect).mockResolvedValueOnce(session);
  render(<PaymentPage />);
}
beforeEach(() => {
  vi.resetAllMocks();
  client.demo = true;
  localStorage.clear();
});
afterEach(cleanup);

it("shows exact terms first, then signs only after explicit approval", async () => {
  start(account());
  vi.mocked(client.create).mockResolvedValue(account([direct]));
  vi.mocked(client.pay).mockResolvedValue(
    account([{ ...direct, status: "confirmed", hash: "e".repeat(64) }]),
  );
  await click(/^Sol/);
  await click("Review payment");
  expect(await screen.findByText(luna)).toBeTruthy();
  expect(screen.getByText("2.001 XLM")).toBeTruthy();
  expect(screen.getByText("X account ID · 101")).toBeTruthy();
  expect(client.pay).not.toHaveBeenCalled();
  await click("Sign simulated payment");
  expect(await screen.findByText("Paid")).toBeTruthy();
  expect(screen.getByText("eeeeeee…eeeee")).toBeTruthy();
  expect(client.pay).toHaveBeenCalledExactlyOnceWith(direct);
  expect(screen.queryByText("Sign simulated payment")).toBeNull();
});

it("keeps a private invitation unfunded until Nico consents, accepts and Sol signs", async () => {
  const ready: Payment = { ...invite, status: "ready", destination: nico, version: 1 };
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  start(account(), account([], nico), account([ready]));
  vi.mocked(client.create).mockResolvedValue(account([invite]));
  vi.mocked(client.link).mockResolvedValue(account([invite], nico, "202"));
  vi.mocked(client.accept).mockResolvedValue(account([ready], nico, "202"));
  vi.mocked(client.pay).mockResolvedValue(
    account([{ ...ready, status: "confirmed", hash: "f".repeat(64) }]),
  );
  await click(/^Sol/);
  await click("@nico_demo");
  await click("Review payment");
  await click("Copy private invitation");
  await screen.findByText("Invitation copied");
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining(invite.id));
  expect(writeText).not.toHaveBeenCalledWith(expect.stringMatching(/@|XLM|https?:|G[A-Z]{55}/));
  expect(screen.queryByText("Sign simulated payment")).toBeNull();
  await click("Nico");
  await screen.findByText("Link X and wallet");
  fireEvent.click(button("Link X and wallet"));
  expect(client.link).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));
  await click("Link X and wallet");
  await click("Accept invitation");
  await screen.findByText(/Switch to Sol/);
  expect(client.accept).toHaveBeenCalledExactlyOnceWith(invite.id);
  expect(client.pay).not.toHaveBeenCalled();
  expect(screen.queryByText("Sign simulated payment")).toBeNull();
  await click("Sol");
  await click("Sign simulated payment");
  await screen.findByText("Paid");
  expect(client.pay).toHaveBeenCalledExactlyOnceWith(ready);
});

it("validates amounts and handles in Spanish and keeps a stable request key on retry", async () => {
  localStorage.setItem("peep-language", "es");
  vi.mocked(client.connect).mockResolvedValue(account());
  vi.mocked(client.create)
    .mockRejectedValueOnce(new Error("NETWORK"))
    .mockResolvedValue(account([direct]));
  render(
    <LanguageProvider>
      <PaymentPage />
    </LanguageProvider>,
  );
  await click(/^Sol/);
  const person = await screen.findByLabelText("Destinatario en X");
  const amount = screen.getByLabelText(/Importe/);
  fireEvent.change(person, { target: { value: "@@test" } });
  await click("Revisar pago");
  await screen.findByText(/usuario de X válido/);
  fireEvent.change(person, { target: { value: "@LUNA_DEMO" } });
  for (const value of ["0", "1e3", "0.00000001", "-1"]) {
    fireEvent.change(amount, { target: { value } });
    await click("Revisar pago");
    expect(screen.getByRole("alert").textContent).toContain("siete decimales");
  }
  expect(client.create).not.toHaveBeenCalled();
  fireEvent.change(amount, { target: { value: "2,00" } });
  await click("Revisar pago");
  await screen.findByText(/resultado es incierto/);
  await click("Revisar pago");
  await screen.findByText("Cancelar solicitud");
  const [first, second] = vi.mocked(client.create).mock.calls;
  expect(first).toEqual(["luna_demo", "2", expect.any(String)]);
  expect(second).toEqual(first);
});

it.each(["unknown", "submitting", "prepared"] as const)(
  "only reconciles %s after the deadline",
  async (status) => {
    const pending = { ...direct, status, deadline: 1, hash: "a".repeat(64) };
    start(account([pending]));
    vi.mocked(client.reconcile).mockResolvedValue(account([{ ...pending, status: "failed" }]));
    await click(/^Sol/);
    await click("Check transaction");
    expect(client.reconcile).toHaveBeenCalledExactlyOnceWith(direct.id);
    await screen.findByText("Failed");
    expect(client.pay).not.toHaveBeenCalled();
    expect(screen.queryByText("Sign simulated payment")).toBeNull();
  },
);

it("never lets recipients sign outgoing requests and clears history on a session mismatch", async () => {
  start(account([direct], luna, "101"));
  vi.mocked(client.refresh).mockResolvedValue(account([invite]));
  await click(/^Luna/);
  await screen.findByText(/Waiting for the sender/);
  expect(screen.queryByText("Cancel request")).toBeNull();
  expect(screen.queryByText("Sign simulated payment")).toBeNull();
  await click("Refresh");
  await screen.findByText(/Reconnect your wallet/);
  expect(screen.queryByText(luna)).toBeNull();
  expect(screen.queryByText("@nico_demo")).toBeNull();
});

it("offers wallet connection outside the demo and cancels without signing", async () => {
  client.demo = false;
  start(account([direct]));
  expect(screen.queryByText("Sol")).toBeNull();
  vi.mocked(client.cancel).mockResolvedValue(account([{ ...direct, status: "cancelled" }]));
  await click("Connect wallet");
  await click("Cancel request");
  await screen.findByText("Cancelled");
  expect(client.pay).not.toHaveBeenCalled();
  await click(/New payment/);
  await screen.findByRole("button", { name: "Review payment" });
  expect(screen.queryByRole("button", { name: "@luna_demo" })).toBeNull();
});

it("returns to profile selection on session expiry and reloads the request after login", async () => {
  start(account([direct]), account([direct]));
  vi.mocked(client.pay).mockRejectedValueOnce(new Error("NO_SESSION"));
  await click(/^Sol/);
  await click("Sign simulated payment");
  expect(await screen.findByText(/Reconnect your wallet/)).toBeTruthy();
  expect(screen.queryByText(luna)).toBeNull();
  await click(/^Sol/);
  expect(await screen.findByText(luna)).toBeTruthy();
  expect(client.connect).toHaveBeenCalledTimes(2);
  expect(client.pay).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("retrieves a lost response without presenting a second signing prompt", async () => {
  start(account([direct]));
  vi.mocked(client.pay).mockRejectedValueOnce(new Error("UNKNOWN"));
  vi.mocked(client.refresh).mockResolvedValue(
    account([{ ...direct, status: "unknown", hash: "b".repeat(64) }]),
  );
  await click(/^Sol/);
  await click("Sign simulated payment");
  await screen.findByText("Check transaction");
  expect(screen.queryByText("Sign simulated payment")).toBeNull();
  expect(client.refresh).toHaveBeenCalledTimes(1);
  expect(client.pay).toHaveBeenCalledTimes(1);
});

it("requires a new wallet connection and consent after a real-mode session expires", async () => {
  client.demo = false;
  start(account(), account());
  vi.mocked(client.link)
    .mockRejectedValueOnce(new Error("NO_SESSION"))
    .mockResolvedValueOnce(account([], sol, "303"));
  vi.mocked(client.unlink).mockResolvedValueOnce(account());
  for (let i = 0; i < 2; i++) {
    await click("Connect wallet");
    await screen.findByText(/After returning from X/);
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox"));
    await click("Link X and wallet");
  }
  await click("Unlink X");
  await screen.findByText("Link X and wallet");
  expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
  expect(client.link).toHaveBeenCalledTimes(2);
  expect(client.unlink).toHaveBeenCalledTimes(1);
});
