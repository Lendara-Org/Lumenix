import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { App } from "./App.tsx";

it("says it runs on testnet only", () => {
  expect(renderToStaticMarkup(<App />)).toContain("testnet only");
});
