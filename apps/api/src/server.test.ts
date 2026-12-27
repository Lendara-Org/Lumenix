import { Keypair } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { loadConfig } from "./config.ts";
import { buildServer } from "./server.ts";

it("reports health and network", async () => {
  const app = buildServer(loadConfig({}));
  const response = await app.inject("/health");

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ status: "ok", network: "testnet" });
});

it("names the bot's account without revealing its key", async () => {
  const keypair = Keypair.random();
  const app = buildServer(loadConfig({ OPERATOR_SECRET_KEY: keypair.secret() }));

  expect((await app.inject("/bot")).json()).toEqual({
    handle: "peep",
    operator: keypair.publicKey(),
  });
  expect((await buildServer(loadConfig({})).inject("/bot")).json()).toMatchObject({
    operator: null,
  });
});
