// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PeepSection } from "./PeepSection.tsx";
import { winner } from "./peeps.ts";
import { shareImage } from "./shareImage.ts";

vi.mock("./shareImage.ts", () => ({ shareImage: vi.fn() }));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  vi.mocked(shareImage).mockResolvedValue(new Blob());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const press = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
};

async function answerAll() {
  press("Find yours");
  press("Let's do something together!");
  press("I ask who else uses it");
  await act(async () => {
    press("I talk it over with someone");
    await Promise.resolve();
  });
}

describe("winner", () => {
  it("picks the most repeated answer, or the first when all differ", () => {
    expect(winner(["chill", "guard", "guard"])).toBe("guard");
    expect(winner(["scout", "guard", "chill"])).toBe("scout");
  });
});

describe("PeepSection", () => {
  it("asks nothing until the visitor wants, and can be skipped", () => {
    render(<PeepSection />);
    expect(screen.queryByRole("dialog")).toBeNull();
    press("Find yours");
    expect(screen.getByRole("dialog")).toBeDefined();
    press("Skip");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("flips a card", () => {
    render(<PeepSection />);
    const flip = screen.getByRole("button", { name: "Flip Spark's card" });
    fireEvent.click(flip);
    expect(flip.getAttribute("aria-pressed")).toBe("true");
  });

  it("gives a Peep and links to a post on X with its page", async () => {
    render(<PeepSection />);
    await answerAll();
    expect(screen.getByRole("heading", { name: "You're Buddy" })).toBeDefined();
    const href = screen.getByRole("link", { name: "Share on X" }).getAttribute("href") ?? "";
    const post = new URL(href);
    expect(post.origin + post.pathname).toBe("https://x.com/intent/post");
    expect(post.searchParams.get("text")).toContain("https://peep-trade.vercel.app/p/buddy");
    // The mention must not open the post, or the bot would take it for a command.
    expect(post.searchParams.get("text")).toMatch(/^I got .+ @Peep_Trade /);
  });

  it("jumps to the section when a shared link opens it", () => {
    const jump = vi.fn();
    HTMLElement.prototype.scrollIntoView = jump;
    window.history.replaceState(null, "", "/#peeps");
    render(<PeepSection />);
    expect(jump).toHaveBeenCalledOnce();
    window.history.replaceState(null, "", "/");
  });

  it("says so and disables the download when the image cannot be made", async () => {
    vi.mocked(shareImage).mockRejectedValue(new Error("no canvas"));
    render(<PeepSection />);
    await answerAll();
    expect(screen.getByText(/couldn't make the image/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Download card" })).toHaveProperty("disabled", true);
  });
});
