import { Keypair } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./database.ts";
import { buildServer } from "./server.ts";
import { NOW } from "./testing.ts";

const deps = { db: openDatabase(":memory:"), now: () => NOW };

it("reports health and network", async () => {
  const app = buildServer(loadConfig({}), deps);
  const response = await app.inject("/health");

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ status: "ok", network: "testnet" });
});

it("names the bot's account without revealing its key", async () => {
  const keypair = Keypair.random();
  const app = buildServer(loadConfig({ OPERATOR_SECRET_KEY: keypair.secret() }), deps);

  expect((await app.inject("/bot")).json()).toEqual({
    handle: "Peep_Trade",
    operator: keypair.publicKey(),
    canLinkX: false,
    live: false,
    payments: true,
  });
  expect((await buildServer(loadConfig({}), deps).inject("/bot")).json()).toMatchObject({
    operator: null,
  });
});

it("keeps OAuth offline even with configured credentials", async () => {
  const app = buildServer(
    loadConfig({ X_OAUTH_CLIENT_ID: "id", X_OAUTH_CLIENT_SECRET: "secret" }),
    deps,
  );
  expect((await app.inject("/bot")).json()).toMatchObject({ canLinkX: false, live: false });
});
