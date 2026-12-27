import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { Keypair } from "@stellar/stellar-sdk";
import type { Config } from "./config.ts";

export function buildServer(config: Config, options: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(options);

  app.get("/health", () => ({ status: "ok", network: config.NETWORK }));

  // Public data: the dashboard names this account in the owner's rules.
  const operator = config.OPERATOR_SECRET_KEY
    ? Keypair.fromSecret(config.OPERATOR_SECRET_KEY).publicKey()
    : null;
  app.get("/bot", () => ({ handle: config.X_BOT_HANDLE, operator }));

  return app;
}
