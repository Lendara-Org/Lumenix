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
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  URL.createObjectURL = vi.fn(() => "blob:card");
  URL.revokeObjectURL = vi.fn();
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

  it("gives a Peep and opens X with the text, without publishing anything", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    render(<PeepSection />);
    await answerAll();
    expect(screen.getByRole("heading", { name: "You're Buddy" })).toBeDefined();
    press("Share on X");
    expect(open).toHaveBeenCalledWith(
      expect.stringContaining("https://x.com/intent/post?text=I%20got%20Buddy"),
      "_blank",
      "noopener",
    );
    expect(screen.getByText(/Attach it to your post/)).toBeDefined();
  });

  it("says so and disables sharing when the image cannot be made", async () => {
    vi.mocked(shareImage).mockRejectedValue(new Error("no canvas"));
    render(<PeepSection />);
    await answerAll();
    expect(screen.getByText(/couldn't make the image/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Share on X" })).toHaveProperty("disabled", true);
  });
});
