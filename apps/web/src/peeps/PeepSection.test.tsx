// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PeepSection } from "./PeepSection.tsx";
import { winner } from "./peeps.ts";
import { shareImage } from "./shareImage.ts";

vi.mock("./shareImage.ts", () => ({ shareImage: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  vi.mocked(shareImage).mockResolvedValue(new Blob());
});
afterEach(() => {
  cleanup();
  localStorage.clear();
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

  it("opens X directly even when a desktop browser supports sharing files", async () => {
    const share = vi.fn();
    const fetch = vi.fn();
    vi.stubGlobal("navigator", { language: "en", canShare: () => true, share });
    vi.stubGlobal("fetch", fetch);
    render(<PeepSection />);
    await answerAll();
    expect(screen.getByRole("link", { name: "Share on X" }).getAttribute("href")).toMatch(
      /^https:\/\/x\.com\/intent\/post\?/,
    );
    expect(screen.queryByRole("button", { name: "Share on X" })).toBeNull();
    expect(share).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("waits for a phone attachment before enabling the button", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
    vi.stubGlobal("navigator", { language: "en", canShare: () => true, share: vi.fn() });
    const pending = Promise.withResolvers<Blob>();
    vi.mocked(shareImage).mockReturnValueOnce(pending.promise);
    render(<PeepSection />);
    await answerAll();
    expect(screen.getByRole("button", { name: "Preparing card…" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.queryByRole("link", { name: "Share on X" })).toBeNull();
    await act(async () => {
      pending.resolve(new Blob());
      await pending.promise;
    });
    expect(screen.getByRole("button", { name: "Share on X" })).toHaveProperty("disabled", false);
  });

  it("keeps a web link when file sharing is unsupported", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    const share = vi.fn();
    vi.stubGlobal("navigator", { language: "en", canShare: () => false, share });
    render(<PeepSection />);
    await answerAll();
    expect(screen.getByRole("link", { name: "Share on X" })).toHaveProperty("target", "_blank");
    expect(screen.queryByRole("button", { name: "Share on X" })).toBeNull();
    expect(share).not.toHaveBeenCalled();
  });

  it("keeps the file after cancellation and offers the link after a sharing error", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    const share = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"))
      .mockRejectedValueOnce(new Error("Blocked"));
    vi.stubGlobal("navigator", { language: "en", canShare: () => true, share });
    const open = vi.spyOn(window, "open");
    render(<PeepSection />);
    await answerAll();
    for (let attempt = 0; attempt < 2; attempt++) {
      await act(async () => {
        press("Share on X");
        await Promise.resolve();
      });
    }
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Share on X" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Tap Share on X again");
    expect(screen.getByRole("link", { name: "Share on X" })).toBeDefined();
  });

  it("uses the PNG when the phone cannot share an MP4", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const canShare = ({ files }: ShareData) => files?.[0]?.type === "image/png";
    vi.stubGlobal("navigator", { language: "en", canShare, share });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("video")));
    render(<PeepSection />);
    await answerAll();
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    press("Share on X");
    expect(share).toHaveBeenCalledWith({
      files: [expect.objectContaining({ type: "image/png" })],
      text: expect.stringContaining("/p/buddy") as string,
    });
  });

  it("hands the moving card and the text to the phone's share menu", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    vi.stubGlobal("navigator", { language: "en", canShare: () => true, share });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("video")));
    render(<PeepSection />);
    await answerAll();
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    press("Share on X");
    expect(share).toHaveBeenCalledWith({
      files: [expect.objectContaining({ name: "peep-buddy.mp4", type: "video/mp4" })],
      text: expect.stringContaining("/p/buddy") as string,
    });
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
