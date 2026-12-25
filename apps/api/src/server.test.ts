import { expect, it } from "vitest";
import { loadConfig } from "./config.ts";
import { buildServer } from "./server.ts";

it("reports health and network", async () => {
  const app = buildServer(loadConfig({}));
  const response = await app.inject("/health");

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ status: "ok", network: "testnet" });
});
