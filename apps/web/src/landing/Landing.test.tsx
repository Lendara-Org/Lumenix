// @vitest-environment jsdom
import { en } from "../i18n/en.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { practice } from "./practice.ts";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("practice", () => {
  it.each([
    ["@Peep_Trade swap 2 XLM to AQUA", "pass", "905 AQUA"],
    ["@Peep_Trade swap 3 XLM to AQUA", "pass", "3 XLM"],
    ["@Peep_Trade swap 3.1 XLM to AQUA", "blocked", "over your 3 XLM limit"],
    ["@Peep_Trade quote 8 XLM to AQUA", "pass", "Nothing moves"],
    ["@Peep_Trade status", "pass", "last swap"],
    ["@Peep_Trade swap 2 AQUA to XLM", "unclear", "only swaps XLM to AQUA"],
    ["@Peep_Trade send 2 XLM to @friend", "pass", "sends 2 XLM to @friend, if you approved"],
    ["@Peep_Trade send 3 XLM to friend", "pass", "3 XLM"],
    ["@Peep_Trade send 3.1 XLM to @friend", "blocked", "over your 3 XLM limit"],
    ["@Peep_Trade send 2 AQUA to @friend", "unclear", "or sends XLM"],
    ["@Peep_Trade send 2 USDC to @friend", "pass", "sends 2 USDC to @friend"],
    ["@Peep_Trade send 4 USDC to @friend", "blocked", "over your 3 USDC limit"],
    ["@Peep_Trade swap 2 XLM to USDC", "unclear", "only swaps XLM to AQUA"],
    ["@Peep_Trade swap 2 USDC to XLM", "unclear", "only swaps XLM to AQUA"],
    ["@Peep_Trade swap lots XLM to AQUA", "unclear", "plain number"],
    ["swap 2 XLM to AQUA", "unclear", "Start with @Peep_Trade"],
    ["@Peep_Trade withdraw 2 XLM", "unclear", "only the command"],
  ])("%s", (post, verdict, detail) => {
    const result = practice(post, 3, en.practice);
    expect(result.verdict).toBe(verdict);
    expect(result.detail).toContain(detail);
  });
});

describe("Landing", () => {
  it("says what Peep is and that it is a preview", () => {
    render(<App />);
    expect(screen.getByText("A trading bot you control from X")).toBeDefined();
    expect(screen.getByText(/test tokens only.*Not audited/)).toBeDefined();
  });

  it("tells the swap, the payment and the blocked order, and can be paused", () => {
    vi.useFakeTimers();
    const { container } = render(<App />);
    const phase = () => container.querySelector(".story")?.getAttribute("data-phase");
    expect(screen.getByText("From your vault, straight to your friend.")).toBeDefined();
    expect(screen.getByText(/over your 3 XLM limit\. Nothing moved/)).toBeDefined();
    expect(phase()).toBe("blocked");
    advance(4_800);
    expect(phase()).toBe("posting");
    expect(screen.getByText("905 AQUA")).toBeDefined();
    advance(2_200);
    advance(2_100);
    advance(2_600);
    expect(phase()).toBe("posting");
    expect(screen.getByText("@Peep_Trade send 2 XLM to @friend")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Pause the example" }));
    advance(30_000);
    expect(phase()).toBe("posting");
  });

  it("answers a sample post as the limit changes", () => {
    render(<App />);
    const [size, limit] = screen.getAllByRole("slider");
    if (!size || !limit) throw new Error("Missing sliders");
    fireEvent.change(size, { target: { value: "8" } });
    expect(screen.getByDisplayValue("@Peep_Trade swap 8 XLM to AQUA")).toBeDefined();
    expect(screen.getByText(/8 XLM is over your 3 XLM limit\. Nothing moves/)).toBeDefined();
    fireEvent.change(limit, { target: { value: "9" } });
    expect(screen.getByText("Would swap")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Write your post"), { target: { value: "hello" } });
    expect(screen.getByText("Not a command")).toBeDefined();
  });

  it("practices a payment and keeps the recipient while the amount changes", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("radio", { name: "Pay someone" }));
    expect(screen.getByDisplayValue("@Peep_Trade send 2 XLM to @friend")).toBeDefined();
    expect(screen.getByText("Would pay")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Write your post"), {
      target: { value: "@Peep_Trade send 2 XLM to @Karu_1" },
    });
    const [size] = screen.getAllByRole("slider");
    if (!size) throw new Error("Missing slider");
    fireEvent.change(size, { target: { value: "8" } });
    expect(screen.getByDisplayValue("@Peep_Trade send 8 XLM to @Karu_1")).toBeDefined();
    expect(screen.getByText(/8 XLM is over your 3 XLM limit\. Nothing moves/)).toBeDefined();

    fireEvent.click(screen.getByRole("radio", { name: "Swap" }));
    expect(screen.getByDisplayValue("@Peep_Trade swap 8 XLM to AQUA")).toBeDefined();
  });

  it("shows what stops when Peep is off", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByText("No swaps while Peep is off")).toBeDefined();
  });

  it("switches to Spanish and remembers it, but keeps the command in English", () => {
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "ES · Cambiar a español" }));
    expect(screen.getByText("Un bot de trading que controlas desde X")).toBeDefined();
    expect(document.documentElement.lang).toBe("es");
    expect(screen.getByDisplayValue("@Peep_Trade swap 2 XLM to AQUA")).toBeDefined();
    unmount();

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "EN · Switch to English" }));
    expect(screen.getByText("A trading bot you control from X")).toBeDefined();
  });

  it("starts in Spanish when the browser is in Spanish", () => {
    vi.stubGlobal("navigator", { language: "es-CR" });
    render(<App />);
    expect(screen.getByText("Cómo funciona", { selector: "h2" })).toBeDefined();
  });

  it("opens the dashboard without leaving the page", async () => {
    render(<App />);
    window.scrollTo = vi.fn();
    const [link] = screen.getAllByRole("link", { name: "Open dashboard" });
    if (link) fireEvent.click(link);
    expect(window.location.pathname).toBe("/app");
    // The first import of the Stellar SDK takes a moment.
    expect(
      await screen.findByText(/Looking for your wallet|Get started/, {}, { timeout: 10_000 }),
    ).toBeDefined();
    act(() => {
      window.history.replaceState(null, "", "/");
    });
  }, 15_000);
});
