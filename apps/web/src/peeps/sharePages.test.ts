import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PEEP_IDS, sharePage, SITE } from "./peeps.ts";

const file = (path: string) => new URL(`../../public/p/${path}`, import.meta.url);
const pages = PEEP_IDS.flatMap((id) => [sharePage(id, "en"), sharePage(id, "es")]);

describe("share pages", () => {
  it.each(pages)("%s has its own picture and moving card", (name) => {
    const page = readFileSync(file(`${name}.html`), "utf8");
    const image = `https://${SITE}/p/${name}.jpg`;
    expect(page).toContain(`property="og:image" content="${image}"`);
    expect(page).toContain(`name="twitter:image" content="${image}"`);
    expect(page).toContain('name="twitter:card" content="summary_large_image"');
    for (const field of ["title", "description"]) {
      const value = new RegExp(`property="og:${field}" content="([^"]+)"`).exec(page)?.[1];
      expect(value).toBeTruthy();
      expect(page).toContain(`name="twitter:${field}" content="${String(value)}"`);
    }
    expect(existsSync(file(`${name}.jpg`))).toBe(true);
    expect(existsSync(file(`${name}.mp4`))).toBe(true);
  });
});
