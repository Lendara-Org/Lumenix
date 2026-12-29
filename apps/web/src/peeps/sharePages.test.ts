import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PEEP_IDS, sharePage, SITE } from "./peeps.ts";

const file = (path: string) => new URL(`../../public/p/${path}`, import.meta.url);
const pages = PEEP_IDS.flatMap((id) => [sharePage(id, "en"), sharePage(id, "es")]);

describe("share pages", () => {
  it.each(pages)("%s has its own picture and moving card", (name) => {
    const page = readFileSync(file(`${name}.html`), "utf8");
    expect(page).toContain(`content="https://${SITE}/p/${name}.jpg"`);
    expect(page).toContain('content="summary_large_image"');
    expect(existsSync(file(`${name}.jpg`))).toBe(true);
    expect(existsSync(file(`${name}.mp4`))).toBe(true);
  });
});
