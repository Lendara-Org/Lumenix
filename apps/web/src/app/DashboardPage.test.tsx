// @vitest-environment jsdom
import {
  NO_SWAPS_RATE,
  TESTNET,
  type ActivityEvent,
  type OwnerAction,
  type Vault,
  replacementVaultAddress,
  usdcVaultAddress,
  vaultAddress,
} from "@peep/stellar";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "./DashboardPage.tsx";
import { PayeeProblem, type Session } from "./link.ts";
import type { Services } from "./services.ts";
import { WalletProblem } from "./wallet.ts";

const OWNER = "GAZGFZ7VPLDFZLBN5LGPEE3MXZ4NMSOU5MKNNIPFPWX47PRRKYTB7UFI";
const BOT = "GAQE5GR43AK5FYJFCEPBZRTWDFHAYYJDMVW62F4OK5ACSNJJPTIYRFQA";
const XLM = 10_000_000n;

/** A tiny network: actions change it only after a signature. */
function world() {
  const state = {
    connected: false,
    funded: false,
    aqua: null as bigint | null,
    vault: null as Vault | null,
    /** The vault that replaced the first one. */
    replacement: null as Vault | null,
    /** What the wallet holds, what the USDC vault holds and the vault itself. */
    usdc: null as bigint | null,
    usdcVault: null as Vault | null,
    usdcBalance: 0n,
    payeeUsdc: 0n as bigint | null,
    balance: 0n,
    events: [] as ActivityEvent[],
    operator: BOT as string | null,
    pending: null as OwnerAction | null,
    canLinkX: true,
    live: false,
    session: null as Session | null,
    payments: false,
    names: [] as { handle: string; address: string }[],
    payeeExists: true,
  };
  const log = (event: object) => {
    const id = String(state.events.length);
    state.events.unshift({ id, at: "2026-12-27T17:32:20Z", txHash: id, ...event } as ActivityEvent);
  };
  const apply = (action: OwnerAction) => {
    const { vault } = state;
    if (action.kind === "allowAqua") state.aqua = 0n;
    if (action.kind === "createVault") {
      state.vault = { generation: 0, nextNonce: 0n, policy: null } as Vault;
    }
    if (action.kind === "replaceVault") {
      const wasmHash = TESTNET.paymentWasmHashes[0];
      state.replacement = {
        generation: 0,
        nextNonce: 0n,
        policy: null,
        payees: {},
        wasmHash,
      } as unknown as Vault;
    }
    if (action.kind === "createUsdcVault") {
      const [wasmHash] = TESTNET.paymentWasmHashes;
      const empty = { generation: 0, nextNonce: 0n, policy: null, payees: {}, wasmHash };
      state.usdcVault = empty as unknown as Vault;
    }
    if (action.kind === "setRules" && vault) {
      const { operator, maxPerTrade, budget, minRate, validUntil } = action.rules;
      state.vault = {
        ...vault,
        policy: {
          operator,
          enabled: true,
          maxPerTrade,
          remainingBudget: budget,
          minRateNum: minRate,
          minRateDen: 1n,
          validUntil: BigInt(validUntil),
        },
      };
      log({ name: "policy_set", max_per_trade: maxPerTrade, budget });
    }
    if (action.kind === "revoke" && vault?.policy) {
      state.vault = { ...vault, policy: { ...vault.policy, enabled: false } };
      log({ name: "revoked" });
    }
    if (action.kind === "setPayee" && vault) {
      const { payee, allowance } = action;
      const others = Object.entries(vault.payees).filter(([address]) => address !== payee);
      state.vault = {
        ...vault,
        payees: Object.fromEntries(allowance ? [...others, [payee, allowance]] : others),
      };
      log({ name: "payee_set", payee, allowance });
    }
    if (action.kind === "deposit") {
      state.balance += action.amount;
      log({ name: "deposited", amount: action.amount });
    }
    if (action.kind === "withdraw") {
      state.balance -= action.amount;
      log({ name: "withdrawn", amount: action.amount, token: action.token });
    }
  };
  const visit = vi.fn<(url: string) => void>();
  const sign = vi.fn((xdr: string) => Promise.resolve(xdr));
  const services: Services = {
    transactionId: () => "cafe".repeat(16),
    exclusive: (_key, task) => task(),
    stellar: {
      reconcile: () => Promise.resolve("cafe".repeat(16)),
      wallet: (address) =>
        Promise.resolve({
          exists: address === OWNER ? state.funded : state.payeeExists,
          total: state.funded ? 103n * XLM : 0n,
          spendable: state.funded ? 100n * XLM : 0n,
          aqua: state.aqua,
          usdc: address === OWNER ? state.usdc : state.payeeUsdc,
        }),
      findVault: (owner, id) =>
        Promise.resolve(
          id === replacementVaultAddress(owner)
            ? state.replacement
            : id === usdcVaultAddress(owner)
              ? state.usdcVault
              : state.vault,
        ),
      balance: (_token, id) =>
        Promise.resolve(
          id === replacementVaultAddress(OWNER)
            ? 0n
            : id === usdcVaultAddress(OWNER)
              ? state.usdcBalance
              : state.balance,
        ),
      quote: (amount) => Promise.resolve(amount * 450n),
      activity: () => Promise.resolve([...state.events]),
      prepare: (_owner, action) => {
        state.pending = action;
        return Promise.resolve("xdr");
      },
      submit: () => {
        if (state.pending) apply(state.pending);
        return Promise.resolve("cafe".repeat(16));
      },
    },
    wallet: {
      connect: () => {
        state.connected = true;
        return Promise.resolve(OWNER);
      },
      restore: () => Promise.resolve(state.connected ? OWNER : null),
      sign,
      signMessage: (message) => Promise.resolve(`signed ${message}`),
    },
    x: {
      orders: () => Promise.resolve([]),
      payees: () => Promise.resolve([...state.names]),
      savePayee: (name) => {
        state.names.push({ ...name, handle: name.handle.toLowerCase() });
        return Promise.resolve();
      },
      logout: () => {
        state.session = null;
        return Promise.resolve();
      },
      session: () => Promise.resolve(state.session),
      signIn: async (address, signMessage) => {
        await signMessage("code");
        state.session = { wallet: address, xHandle: null };
      },
      start: () => Promise.resolve("https://x.com/authorize"),
      unlink: () => {
        if (state.session) state.session = { ...state.session, xHandle: null };
        return Promise.resolve();
      },
    },
    visit,
    bot: () =>
      Promise.resolve({
        handle: "peep",
        operator: state.operator,
        canLinkX: state.canLinkX,
        live: state.live,
        payments: state.payments,
      }),
    fund: () => {
      state.funded = true;
      return Promise.resolve();
    },
  };
  return { state, services, sign, visit, log };
}

async function click(name: string) {
  fireEvent.click(await screen.findByRole("button", { name }));
}

function ready() {
  const network = world();
  Object.assign(network.state, {
    connected: true,
    funded: true,
    aqua: 0n,
    balance: 8n * XLM,
    vault: {
      generation: 1,
      nextNonce: 1n,
      policy: {
        operator: BOT,
        enabled: true,
        maxPerTrade: 3n * XLM,
        remainingBudget: 8n * XLM,
        minRateNum: 400n,
        minRateDen: 1n,
        validUntil: BigInt(Math.floor(Date.now() / 1000) + 7 * 86_400),
      },
    },
  });
  network.log({ name: "policy_set", max_per_trade: 3n * XLM, budget: 10n * XLM });
  network.log({ name: "swapped", amount_in: 2n * XLM, amount_out: 905n * XLM });
  return network;
}

beforeEach(() => {
  localStorage.clear();
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(cleanup);

it("takes a new owner from no wallet to a working vault", async () => {
  const { services, state, sign } = world();
  render(<DashboardPage services={services} />);

  await click("Connect Varial");
  await click("Get free test XLM");

  sign.mockRejectedValueOnce(new WalletProblem("declined"));
  await click("Allow AQUA");
  expect((await screen.findByRole("alert")).textContent).toContain("Nothing moved");
  expect(state.aqua).toBeNull();

  await click("Allow AQUA");
  await click("Create my vault");
  await screen.findByRole("button", { name: "Save rules" });
  expect(screen.getByLabelText(/Lowest price/)).toHaveProperty("value", "405");
  fireEvent.change(screen.getByLabelText(/Total budget/), { target: { value: "1" } });
  expect(screen.getByRole("alert").textContent).toContain("less than one order");
  fireEvent.change(screen.getByLabelText(/Total budget/), { target: { value: "10" } });
  fireEvent.click(screen.getByLabelText("1 day"));
  await click("Save rules");
  await click("Deposit");

  expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeDefined();
  expect(screen.getByText("Peep: On")).toBeDefined();
  expect(state.vault?.policy).toMatchObject({ operator: BOT, maxPerTrade: 3n * XLM });
  expect(state.balance).toBe(10n * XLM);
  expect(screen.getByRole("link", { name: "See it" }).getAttribute("href")).toContain("cafe");
});

it("says before posting what the vault would answer", async () => {
  render(<DashboardPage services={ready().services} />);
  expect(await screen.findByText("Your vault would accept this swap.")).toBeDefined();
  expect(screen.getByText("8 of 10 XLM")).toBeDefined();
  expect(screen.getByText("Swapped 2 XLM for 905 AQUA")).toBeDefined();

  const amount = screen.getByLabelText(/You swap/);
  fireEvent.change(amount, { target: { value: "8" } });
  expect(await screen.findByText("Over your 3 XLM limit per swap or payment.")).toBeDefined();
  fireEvent.change(amount, { target: { value: "x" } });
  expect(screen.getByText("Write an amount, such as 2 or 2.5.")).toBeDefined();
  fireEvent.change(amount, { target: { value: "2.5" } });

  const writeText = vi.fn(() => Promise.resolve());
  Object.assign(navigator, { clipboard: { writeText } });
  await click("Copy post");
  await screen.findByRole("button", { name: "Copied" });
  expect(writeText).toHaveBeenCalledWith("@peep swap 2.5 XLM to AQUA");
  await click("Copy address");
  expect(writeText).toHaveBeenLastCalledWith(vaultAddress(OWNER));
});

it("lets the owner deposit, withdraw and turn Peep off and on", async () => {
  const { services, state } = ready();
  render(<DashboardPage services={services} />);

  const inDialog = async (open: string, confirm: string, amount?: string) => {
    await click(open);
    const dialog = within(screen.getByRole("dialog"));
    if (amount === "all") fireEvent.click(dialog.getByRole("button", { name: "Use all" }));
    else if (amount) {
      fireEvent.change(dialog.getByLabelText(/Amount/), { target: { value: amount } });
    }
    fireEvent.click(dialog.getByRole("button", { name: confirm }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  };

  await inDialog("Deposit", "Deposit", "2");
  expect(state.balance).toBe(10n * XLM);
  await inDialog("Turn off Peep", "Turn off Peep");
  expect(screen.getByText("Peep: Off")).toBeDefined();
  await inDialog("Withdraw", "Withdraw", "all");
  expect(state.balance).toBe(0n);
  expect(state.pending).toMatchObject({ token: TESTNET.assets.XLM.contract });
  await inDialog("Turn on Peep", "Save rules");
  expect(screen.getByText("Peep: Vault empty")).toBeDefined();
});

it("refuses an amount above the balance", async () => {
  const { services, sign } = ready();
  render(<DashboardPage services={services} />);
  await click("Withdraw");
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText(/Amount/), { target: { value: "9" } });
  expect(dialog.getByRole("alert").textContent).toContain("8 XLM");
  fireEvent.submit(dialog.getByLabelText(/Amount/));
  expect(sign).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("does not ask for permission when the bot has no account", async () => {
  const { services, state } = ready();
  state.operator = null;
  render(<DashboardPage services={services} />);
  await click("Change rules");
  expect(screen.getByRole("alert").textContent).toContain("bot is not running");
});

it("links an X account after a signature, and unlinks it", async () => {
  const { services, state, visit } = ready();
  const { unmount } = render(<DashboardPage services={services} />);
  await click("Link my X");
  await waitFor(() => {
    expect(visit).toHaveBeenCalledWith("https://x.com/authorize");
  });
  expect(state.session?.wallet).toBe(OWNER);
  unmount();

  state.session = { wallet: OWNER, xHandle: "ana_dev", vault: vaultAddress(OWNER), generation: 1 };
  render(<DashboardPage services={services} />);
  expect(await screen.findByText(/Linked to @ana_dev/)).toBeDefined();
  await click("Unlink");
  expect(await screen.findByRole("button", { name: "Link my X" })).toBeDefined();
});

it("does not show the X account of another wallet", async () => {
  const { services, state } = ready();
  state.session = { wallet: "GOTHER", xHandle: "ana_dev" };
  render(<DashboardPage services={services} />);
  expect(await screen.findByRole("button", { name: "Link my X" })).toBeDefined();
  expect(screen.queryByText(/ana_dev/)).toBeNull();
});

it("explains why X did not link, once", async () => {
  window.history.replaceState(null, "", "/app?x=taken");
  const { services, state } = ready();
  state.canLinkX = false;
  render(<DashboardPage services={services} />);
  await screen.findByText("Linking X is off");
  expect(screen.getByRole("alert").textContent).toContain("Another wallet");
  expect(window.location.search).toBe("");
});

it("offers to post on X only when the bot is live and the account is linked", async () => {
  const { services, state } = ready();
  const { unmount } = render(<DashboardPage services={services} />);
  expect(await screen.findByText("X bot is off")).toBeDefined();
  unmount();

  state.live = true;
  const second = render(<DashboardPage services={services} />);
  expect(await screen.findByText("Link your X to post")).toBeDefined();
  second.unmount();

  state.session = { wallet: OWNER, xHandle: "ana_dev", vault: vaultAddress(OWNER), generation: 1 };
  render(<DashboardPage services={services} />);
  const link = await screen.findByRole("link", { name: "Post on X" });
  expect(link.getAttribute("href")).toBe(
    "https://x.com/intent/post?text=%40peep%20swap%202%20XLM%20to%20AQUA",
  );
});

it("does not let a substituted operator reach the signing form", async () => {
  const { state, services } = ready();
  state.operator = OWNER;
  render(<DashboardPage services={services} />);
  await click("Change rules");
  expect(screen.queryByRole("button", { name: "Save rules" })).toBeNull();
});
it("preserves emergency withdrawal and revocation without a trustline", async () => {
  const { state, services } = ready();
  state.aqua = null;
  render(<DashboardPage services={services} />);
  expect(await screen.findByRole("button", { name: "Withdraw" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Turn off Peep" })).toBeDefined();
});

it("recovers a lost response after reload without a second signature", async () => {
  const { services, sign } = ready();
  const send = vi.fn(() => Promise.reject(new Error("timeout")));
  services.stellar.submit = send;
  const first = render(<DashboardPage services={services} />);
  await click("Turn off Peep");
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Turn off Peep" }),
  );
  await screen.findByRole("alert");
  expect(send).toHaveBeenCalledOnce();
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Turn off Peep" }),
  );
  await waitFor(() => {
    expect(sign).toHaveBeenCalledOnce();
  });
  first.unmount();
  const reconcile = vi.spyOn(services.stellar, "reconcile");
  render(<DashboardPage services={services} />);
  await screen.findByRole("link", { name: "See it" });
  expect(reconcile).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledOnce();
  expect(sign).toHaveBeenCalledOnce();
});

it("requires a fresh link after the policy changes and keeps the remaining limits", async () => {
  const { services, state } = ready();
  state.live = true;
  state.session = { wallet: OWNER, xHandle: "ana_dev", vault: vaultAddress(OWNER), generation: 0 };
  render(<DashboardPage services={services} />);
  await screen.findByText(/link no longer covers/);
  await screen.findByText("Your vault would accept this swap.");
  expect(screen.queryByRole("link", { name: "Post on X" })).toBeNull();
  await click("Change rules");
  expect(screen.getByLabelText(/Lowest price/)).toHaveProperty("value", "400");
  expect(screen.getByLabelText(/Total budget/)).toHaveProperty("value", "8");
  expect(screen.getByLabelText("Keep expiry")).toHaveProperty("checked", true);
});

it("distinguishes an unavailable history from no events", async () => {
  const { services } = ready();
  services.stellar.activity = () => Promise.reject(new Error("offline"));
  render(<DashboardPage services={services} />);
  await screen.findByText(/Activity is unavailable/);
  expect(screen.queryByText(/Nothing in the last/)).toBeNull();
});
it("uses the contract ID for unknown tokens", async () => {
  const { services, log } = ready();
  log({ name: "withdrawn", token: "OTHER", amount: 1n });
  render(<DashboardPage services={services} />);
  await screen.findByText(/1 base units of OTHER/);
});
it("persists only a verified selection and passes it to linking", async () => {
  const { services } = ready();
  const start = vi.spyOn(services.x, "start");
  const find = vi.spyOn(services.stellar, "findVault");
  render(<DashboardPage services={services} />);
  const input = await screen.findByLabelText("Peep or Lumenix contract ID");
  find.mockRejectedValueOnce(new Error("Wrong owner"));
  fireEvent.change(input, { target: { value: "wrong" } });
  fireEvent.submit(input);
  await screen.findByRole("alert");
  expect(localStorage.getItem("peep:vault:" + OWNER)).toBeNull();
  fireEvent.change(input, { target: { value: "mock-id" } });
  fireEvent.submit(input);
  await waitFor(() => {
    expect(localStorage.getItem("peep:vault:" + OWNER)).toBe("mock-id");
  });
  await click("Link my X");
  await waitFor(() => {
    expect(start).toHaveBeenCalledWith("mock-id");
  });
});
it("refuses a changed envelope before submitting", async () => {
  const { services, sign } = ready();
  sign.mockResolvedValueOnce("changed");
  services.transactionId = (xdr) => (xdr === "changed" ? "a" : "b").repeat(64);
  const send = vi.spyOn(services.stellar, "submit");
  render(<DashboardPage services={services} />);
  await click("Turn off Peep");
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Turn off Peep" }),
  );
  await screen.findByRole("alert");
  expect(send).not.toHaveBeenCalled();
});

it("authenticates on explicit connect without initiating OAuth and never signs on restore", async () => {
  const { services, visit } = world();
  const sign = vi.spyOn(services.wallet, "signMessage");
  const first = render(<DashboardPage services={services} />);
  await click("Connect Varial");
  await screen.findByRole("button", { name: "Get free test XLM" });
  expect(sign).toHaveBeenCalledOnce();
  expect(visit).not.toHaveBeenCalled();
  first.unmount();
  render(<DashboardPage services={services} />);
  await screen.findByRole("button", { name: "Get free test XLM" });
  expect(sign).toHaveBeenCalledOnce();
});
it("recovers an authenticated vault on a fresh device before offering creation", async () => {
  const { services, state } = ready();
  const id = TESTNET.legacy.vault;
  state.session = { wallet: OWNER, xHandle: "ana_dev", generation: 1, vault: id };
  const find = vi.spyOn(services.stellar, "findVault");
  render(<DashboardPage services={services} />);
  await screen.findByText("Peep: On");
  expect(find).toHaveBeenCalledWith(OWNER, id);
});
it("refreshes balances and events from another device while the dashboard stays open", async () => {
  const { services, state, log } = ready();
  const timer = vi.spyOn(window, "setInterval");
  render(<DashboardPage services={services} />);
  await screen.findByText("Peep: On");
  state.balance = 7n * XLM;
  log({ name: "swapped", amount_in: XLM, amount_out: 453n * XLM });
  const refresh = timer.mock.calls.find(([, ms]) => ms === 20000)?.[0];
  expect(typeof refresh).toBe("function");
  if (typeof refresh === "function") refresh();
  await screen.findByText("Swapped 1 XLM for 453 AQUA");
  expect(screen.getByText("7 XLM")).toBeDefined();
  timer.mockRestore();
});
it("allows recovery from a saved vault that no longer resolves without offering a duplicate", async () => {
  const { services } = ready();
  localStorage.setItem("peep:vault:" + OWNER, "unavailable");
  vi.spyOn(services.stellar, "findVault").mockRejectedValueOnce(new Error("Missing vault"));
  render(<DashboardPage services={services} />);
  await screen.findByRole("alert");
  const input = screen.getByLabelText("Peep or Lumenix contract ID");
  expect(screen.queryByRole("button", { name: "Create my vault" })).toBeNull();
  fireEvent.change(input, { target: { value: vaultAddress(OWNER) } });
  fireEvent.submit(input);
  await screen.findByText("Peep: On");
});

it("merges authenticated orders with ledger activity once per hash", async () => {
  const { services, state } = ready();
  state.session = { wallet: OWNER, xHandle: null };
  const tx = state.events[0]?.txHash ?? "hash";
  services.x.orders = () =>
    Promise.resolve([
      {
        id: 2,
        status: "pending",
        postedAt: 1800000000,
        amountIn: 1n,
        amountOut: null,
        txHash: null,
        error: null,
      },
      {
        id: 1,
        status: "confirmed",
        postedAt: 1800000000,
        amountIn: 2n * XLM,
        amountOut: 905n * XLM,
        txHash: tx,
        error: null,
      },
    ]);
  render(<DashboardPage services={services} />);
  await screen.findByText(/Pending.*0.0000001 XLM/);
  expect(screen.getAllByText("Swapped 2 XLM for 905 AQUA")).toHaveLength(1);
});

it("retires the original deposit form after background receipt confirmation", async () => {
  const { services, sign } = ready();
  const send = services.stellar.submit;
  services.stellar.submit = async (xdr) => {
    await send(xdr);
    throw new Error("lost response");
  };
  render(<DashboardPage services={services} />);
  await click("Deposit");
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText(/Amount/), { target: { value: "2" } });
  fireEvent.click(dialog.getByRole("button", { name: "Deposit" }));
  await screen.findByRole("alert");
  fireEvent.focus(window);
  await screen.findByRole("link", { name: "See it" });
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(sign).toHaveBeenCalledOnce();
});

it("keeps wallet reserves visible and withdrawal available after depositing the maximum", async () => {
  const { services } = ready();
  services.stellar.wallet = () =>
    Promise.resolve({ exists: true, total: 24000001n, spendable: 0n, aqua: 0n, usdc: null });
  render(<DashboardPage services={services} />);
  expect((await screen.findByText(/2\.4000001 XLM/)).textContent).toContain("0 XLM available");
  expect(screen.getByRole("button", { name: "Deposit" })).toHaveProperty("disabled", true);
  await click("Withdraw");
  expect(screen.getByRole("dialog")).toBeDefined();
});

it("offers only the authorized amount in a bounded X session", async () => {
  const { state, services } = ready();
  state.live = true;
  state.session = { wallet: OWNER, xHandle: "ana_dev", vault: vaultAddress(OWNER), generation: 1 };
  services.bot = () =>
    Promise.resolve({
      live: true,
      operator: BOT,
      handle: "Peep_Trade",
      canLinkX: true,
      payments: false,
      trialUntil: Math.floor(Date.now() / 1000) + 300,
    });
  render(<DashboardPage services={services} />);
  expect(await screen.findByRole("link", { name: "Post on X" })).toBeDefined();
  fireEvent.change(screen.getByLabelText(/You swap/), { target: { value: "1" } });
  expect(screen.queryByRole("link", { name: "Post on X" })).toBeNull();
  expect(screen.getByText("This test accepts one post, for 2 XLM.")).toBeDefined();
});

const FRIEND = "GCG2R2ETKZQ3GDTE6YUZE2AXZXZDBTO5JB3KKYLIFI5HKRSSCXOGVROG";

function readyToPay() {
  const network = ready();
  const { state } = network;
  state.payments = true;
  state.session = { wallet: OWNER, xHandle: null };
  if (state.vault)
    state.vault = { ...state.vault, wasmHash: TESTNET.paymentWasmHashes[0], payees: {} };
  return network;
}

async function fillPayee(handle: string, address: string, limit: string) {
  await click("Approve someone");
  for (const [label, value] of [
    [/X username/, handle],
    [/Stellar address/, address],
    [/Limit, in XLM/, limit],
  ] as const)
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

it("approves a person after confirming the address, changes the limit and removes them", async () => {
  const { services, state, sign } = readyToPay();
  render(<DashboardPage services={services} />);
  await fillPayee("@Ar3lisa", FRIEND, "4");
  const approve = screen.getByRole("button", { name: "Approve" });
  expect(approve).toHaveProperty("disabled", true);
  expect(screen.getByRole("dialog").textContent).toContain(FRIEND);
  fireEvent.click(screen.getByLabelText(/Ar3lisa gave me this address/));
  fireEvent.click(approve);

  expect(await screen.findByText("@ar3lisa")).toBeDefined();
  expect(state.vault?.payees).toEqual({ [FRIEND]: 4n * XLM });
  expect(state.names).toEqual([{ handle: "ar3lisa", address: FRIEND }]);
  expect(sign).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByLabelText("Pay someone"));
  expect(screen.getByText("@peep send 2 XLM to @ar3lisa")).toBeDefined();
  expect(screen.getByText("Your vault would accept this payment.")).toBeDefined();
  fireEvent.change(screen.getByLabelText(/You send/), { target: { value: "5" } });
  expect(screen.getByText(/Over your 3 XLM limit/)).toBeDefined();
  expect(screen.getByText("Approved @ar3lisa: up to 4 XLM")).toBeDefined();

  await click("Change @ar3lisa");
  expect(screen.getByLabelText(/Stellar address/)).toHaveProperty("readOnly", true);
  fireEvent.change(screen.getByLabelText(/Limit, in XLM/), { target: { value: "6" } });
  fireEvent.click(screen.getByLabelText(/gave me this address/));
  await click("Approve");
  await waitFor(() => {
    expect(state.vault?.payees).toEqual({ [FRIEND]: 6n * XLM });
  });

  await click("Remove @ar3lisa");
  await click("Remove");
  await waitFor(() => {
    expect(state.vault?.payees).toEqual({});
  });
  expect(await screen.findByText("Removed @ar3lisa")).toBeDefined();
});

it("does not approve a bad address, the owner's own, or one that is not active", async () => {
  const { services, state, sign } = readyToPay();
  render(<DashboardPage services={services} />);
  for (const address of [OWNER, vaultAddress(OWNER), FRIEND.slice(0, -1)]) {
    await fillPayee("ar3lisa", address, "4");
    expect(screen.getByRole("alert").textContent).toContain("another Stellar wallet");
    expect(screen.queryByRole("checkbox")).toBeNull();
    await click("Close");
  }
  state.payeeExists = false;
  await fillPayee("ar3lisa", FRIEND, "4");
  fireEvent.click(screen.getByRole("checkbox"));
  await click("Approve");
  expect((await screen.findByRole("alert")).textContent).toContain("not active");
  expect(state.names).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});

it("signs nothing if the name cannot be saved", async () => {
  const { services, sign } = readyToPay();
  services.x.savePayee = () => Promise.reject(new PayeeProblem("unsaved"));
  render(<DashboardPage services={services} />);
  await fillPayee("ar3lisa", FRIEND, "4");
  fireEvent.click(screen.getByRole("checkbox"));
  await click("Approve");
  expect((await screen.findByRole("alert")).textContent).toContain("Nothing was approved");
  expect(sign).not.toHaveBeenCalled();
});

it("shows payments in the activity and addresses without a name", async () => {
  const { services, state, log } = readyToPay();
  if (state.vault) state.vault = { ...state.vault, payees: { [FRIEND]: 2n * XLM } };
  log({ name: "paid", payee: FRIEND, amount: 2n * XLM });
  services.x.orders = () =>
    Promise.resolve([
      {
        id: 1,
        status: "rejected",
        postedAt: 1,
        amountIn: 3n * XLM,
        amountOut: null,
        txHash: null,
        error: null,
        payeeHandle: "bea",
      },
    ]);
  render(<DashboardPage services={services} />);
  expect(await screen.findByText("Sent 2 XLM to GCG2…VROG")).toBeDefined();
  expect(screen.getByText(/2 XLM left/)).toBeDefined();
  expect(screen.getByText("Rejected · 3 XLM → @bea")).toBeDefined();
  // Nobody without a name can be paid from a post.
  expect(screen.queryByLabelText("Pay someone")).toBeNull();
});

it("explains that an older vault cannot pay, and hides payments where the API has none", async () => {
  const { services, state } = readyToPay();
  if (state.vault) state.vault = { ...state.vault, wasmHash: TESTNET.vaultWasmHashes[1] };
  const { unmount } = render(<DashboardPage services={services} />);
  expect(await screen.findByText(/created before payments existed/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "Approve someone" })).toBeNull();
  unmount();
  state.payments = false;
  render(<DashboardPage services={services} />);
  await screen.findByRole("heading", { name: "Dashboard" });
  expect(screen.queryByText("People Peep can pay")).toBeNull();
});

it("creates a new vault for the same wallet and keeps the previous one within reach", async () => {
  const { services, state, sign } = readyToPay();
  if (state.vault) state.vault = { ...state.vault, wasmHash: TESTNET.vaultWasmHashes[1] };
  const fresh = replacementVaultAddress(OWNER);
  const { unmount } = render(<DashboardPage services={services} />);
  await click("Create a new vault");

  await screen.findByRole("heading", { name: "Get started" });
  expect(state.pending).toEqual({ kind: "replaceVault", vault: vaultAddress(OWNER) });
  expect(sign).toHaveBeenCalledOnce();
  expect(localStorage.getItem("peep:vault:" + OWNER)).toBe(fresh);
  expect(screen.getByText(/previous vault still holds 8 XLM/)).toBeDefined();

  await click("Open the previous vault");
  expect(await screen.findByText("8 XLM")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Create a new vault" })).toBeNull();
  await click("Open the new vault");
  await screen.findByRole("heading", { name: "Get started" });
  unmount();

  // Another device knows neither choice, and still finds both.
  localStorage.clear();
  render(<DashboardPage services={services} />);
  await screen.findByRole("button", { name: "Open the new vault" });
});

it("mentions an empty previous vault only while Peep has permission there", async () => {
  const { services, state } = readyToPay();
  state.replacement = state.vault;
  state.balance = 0n;
  localStorage.setItem("peep:vault:" + OWNER, replacementVaultAddress(OWNER));
  const { unmount } = render(<DashboardPage services={services} />);
  await screen.findByText(/previous vault, which is empty/);
  unmount();
  if (state.vault?.policy)
    state.vault = { ...state.vault, policy: { ...state.vault.policy, enabled: false } };
  render(<DashboardPage services={services} />);
  await screen.findByRole("heading", { name: "Dashboard" });
  expect(screen.queryByText(/previous vault/)).toBeNull();
});

it("says that it refreshed", async () => {
  const { services, state } = readyToPay();
  render(<DashboardPage services={services} />);
  await screen.findByText(/^Updated at/);
  state.balance = 9n * XLM;
  await click("Refresh");
  expect(screen.getByText("Refreshing…")).toBeDefined();
  await screen.findByText(/^Updated at/);
  expect(screen.getByText("9 XLM")).toBeDefined();
});

it("signs out of the dashboard until the visitor connects again", async () => {
  const { services, state, sign } = readyToPay();
  const { unmount } = render(<DashboardPage services={services} />);
  await click("Sign out");
  await screen.findByRole("button", { name: "Connect Varial" });
  expect(state.session).toBeNull();
  expect(document.body.textContent).not.toContain("8 XLM");

  // Varial still allows this site, but neither coming back nor reloading opens the account.
  const restore = vi.spyOn(services.wallet, "restore");
  fireEvent.focus(window);
  unmount();
  render(<DashboardPage services={services} />);
  await click("Connect Varial");
  await screen.findByRole("heading", { name: "Dashboard" });
  expect(restore).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

it("does not say it signed out if the server kept the session", async () => {
  const { services } = readyToPay();
  services.x.logout = () => Promise.reject(new Error("offline"));
  render(<DashboardPage services={services} />);
  await click("Sign out");
  await screen.findByRole("alert");
  expect(screen.getByRole("heading", { name: "Dashboard" })).toBeDefined();
});

describe("the USDC vault", () => {
  const PERSON = "GC4NA75MPXPVZD26HMIWCG5GPZU4COFFAAHLLZ4DKAZFZS3XWIDZ35HJ";
  const USDC_ID = usdcVaultAddress(OWNER);
  const policy = {
    operator: BOT,
    enabled: true,
    maxPerTrade: 3n * XLM,
    remainingBudget: 10n * XLM,
    minRateNum: NO_SWAPS_RATE,
    minRateDen: 1n,
    validUntil: BigInt(Math.floor(Date.now() / 1000) + 86_400),
  };
  const usdcVault = (change: object = {}) =>
    ({
      generation: 1,
      nextNonce: 0n,
      policy,
      payees: {},
      wasmHash: TESTNET.paymentWasmHashes[0],
      ...change,
    }) as unknown as Vault;

  function open(change: object = {}) {
    const network = ready();
    localStorage.setItem(`peep:vault:${OWNER}`, USDC_ID);
    Object.assign(network.state, {
      payments: true,
      usdc: 50n * XLM,
      usdcBalance: 5n * XLM,
      usdcVault: usdcVault(),
      session: { wallet: OWNER, xHandle: null },
      ...change,
    });
    render(<DashboardPage services={network.services} />);
    return network;
  }

  it("is offered next to the XLM vault, created once and left again", async () => {
    const { state, services } = ready();
    render(<DashboardPage services={services} />);
    await screen.findByText("Your vault");
    // An API without payments could never use it.
    expect(screen.queryByRole("navigation", { name: "Your vaults" })).toBeNull();
    cleanup();

    state.payments = true;
    render(<DashboardPage services={services} />);
    fireEvent.click(await screen.findByRole("button", { name: /Create USDC vault/ }));
    expect(await screen.findByText("Your USDC vault")).toBeDefined();
    expect(screen.getByText("0 USDC")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /^XLM/ }));
    expect(await screen.findByText("Your vault")).toBeDefined();
    expect(screen.getByRole("button", { name: /^XLM/ }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("button", { name: /^USDC Only pay/ })).toBeDefined();
  });

  it("sets rules without a price, so that the vault can never swap", async () => {
    const { services } = open({ usdcVault: usdcVault({ policy: null }), usdcBalance: 0n });
    const prepare = vi.spyOn(services.stellar, "prepare");
    await click("Turn on Peep");
    expect(screen.queryByLabelText(/Lowest price/)).toBeNull();
    expect(screen.getByText(/It cannot swap this USDC/)).toBeDefined();
    fireEvent.change(screen.getByLabelText(/Max per order, in USDC/), { target: { value: "2" } });
    await click("Save rules");
    await waitFor(() => {
      expect(prepare).toHaveBeenCalledWith(
        OWNER,
        expect.objectContaining({
          kind: "setRules",
          vault: USDC_ID,
          rules: expect.objectContaining({
            minRate: NO_SWAPS_RATE,
            maxPerTrade: 2n * XLM,
          }) as unknown,
        }),
      );
    });
  });

  it("moves only USDC in and out", async () => {
    const { services } = open();
    const prepare = vi.spyOn(services.stellar, "prepare");
    expect(await screen.findByText("5 USDC")).toBeDefined();
    await click("Deposit");
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText(/Amount in USDC/), { target: { value: "51" } });
    expect(dialog.getByRole("alert").textContent).toContain("50 USDC");
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    await click("Withdraw");
    fireEvent.change(screen.getByLabelText(/Amount in USDC/), { target: { value: "5" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => {
      expect(prepare).toHaveBeenCalledWith(OWNER, {
        kind: "withdraw",
        vault: USDC_ID,
        token: TESTNET.assets.USDC.contract,
        amount: 5n * XLM,
      });
    });
  });

  it("asks for the trustline before a deposit", async () => {
    const { services } = open({ usdc: null, usdcBalance: 0n });
    const prepare = vi.spyOn(services.stellar, "prepare");
    await click("Accept USDC in my wallet");
    expect(prepare).toHaveBeenCalledWith(OWNER, { kind: "allowUsdc" });
    expect(screen.getByRole("button", { name: "Deposit" })).toHaveProperty("disabled", true);
  });

  it("does not approve someone who cannot receive USDC", async () => {
    const { sign, state } = open({ payeeUsdc: null });
    await click("Approve someone");
    fireEvent.change(screen.getByLabelText(/Their X username/), { target: { value: "bea" } });
    fireEvent.change(screen.getByLabelText(/Their Stellar address/), {
      target: { value: PERSON },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    await click("Approve");
    expect((await screen.findByRole("alert")).textContent).toContain("does not accept");
    expect(sign).not.toHaveBeenCalled();
    expect(state.names).toEqual([]);
  });

  it("writes only payments, and only once someone is approved", async () => {
    open();
    expect(await screen.findByText(/Approve someone first/)).toBeDefined();
    cleanup();
    open({
      names: [{ handle: "bea", address: PERSON }],
      usdcVault: usdcVault({ payees: { [PERSON]: 5n * XLM } }),
    });
    expect(await screen.findByText("@peep send 2 USDC to @bea")).toBeDefined();
    expect(screen.queryByRole("radio", { name: "Swap" })).toBeNull();
    expect(screen.getByText("Your vault would accept this payment.")).toBeDefined();
  });

  it("guides a new owner one step at a time, in order", async () => {
    const none = usdcVault({ policy: null });
    const link = { wallet: OWNER, xHandle: "ana_dev", vault: vaultAddress(OWNER), generation: 1 };
    const linked = { ...link, usdc: { vault: USDC_ID, generation: 1 } };
    const payees = { [PERSON]: 5n * XLM };
    for (const [change, title, action] of [
      [
        { usdc: null, usdcBalance: 0n, usdcVault: none },
        "Deposit USDC",
        "Accept USDC in my wallet",
      ],
      [{ usdcBalance: 0n, usdcVault: none }, "Deposit USDC", "Deposit now"],
      [{ usdcVault: none }, "Set your rules", "Set my rules"],
      [{}, "Approve someone", "Choose a person"],
      [{ usdcVault: usdcVault({ payees }), session: link }, "Link your X", "Link X now"],
    ] as const) {
      open(change);
      const guide = await screen.findByRole("region", { name: `Next: ${title}` });
      expect(within(guide).getByRole("button").textContent).toBe(action);
      cleanup();
    }
    open({ usdcVault: usdcVault({ payees }), session: linked });
    expect(await screen.findByText("Linked to @ana_dev")).toBeDefined();
    expect(screen.queryByText(/^Next:/)).toBeNull();
  });

  it("opens the rules from the guide and shows a failed link where the owner looks", async () => {
    open({ usdcVault: usdcVault({ policy: null }) });
    fireEvent.click(
      within(await screen.findByRole("region", { name: /^Next/ })).getByRole("button"),
    );
    expect(screen.getByRole("dialog").textContent).toContain("Your rules");
    cleanup();
    const failing = open({ usdcVault: usdcVault({ payees: { [PERSON]: 5n * XLM } }) });
    failing.services.x.start = () => Promise.reject(new Error("409"));
    await click("Link X now");
    const alert = await screen.findByRole("alert");
    expect(document.activeElement).toBe(alert);
  });

  it("asks for the rules before linking X", async () => {
    const session = { wallet: OWNER, xHandle: null as string | null };
    const usdc = usdcVault({ policy: null });
    open({ session, usdcVault: usdc });
    expect(await screen.findByText(/Set your rules first/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Link my X" })).toBeNull();
    cleanup();
    open({ session: { ...session, xHandle: "ana_dev" }, usdcVault: usdc });
    expect(await screen.findByText(/Set your rules first/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Link my X" })).toBeNull();
    expect(screen.getByRole("button", { name: "Unlink" })).toBeDefined();
  });

  it("needs its own link with X", async () => {
    const link = { wallet: OWNER, xHandle: "ana_dev", vault: vaultAddress(OWNER), generation: 1 };
    open({ session: link });
    expect(await screen.findByText("Link @ana_dev again")).toBeDefined();
    cleanup();
    open({ session: { ...link, usdc: { vault: USDC_ID, generation: 1 } } });
    expect(await screen.findByText("Linked to @ana_dev")).toBeDefined();
  });
});
