import type { DatabaseSync } from "node:sqlite";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { Keypair } from "@stellar/stellar-sdk";
import { registerAuth } from "./auth/routes.ts";
import { AuthStore } from "./auth/store.ts";
import { XIdentity } from "./auth/x.ts";
import type { Config } from "./config.ts";
import { OrderStore } from "./orders/store.ts";

export interface ServerDeps {
  db: DatabaseSync;
  /** Unix seconds. */
  now: () => number;
  /** Reaches X. Tests replace it. */
  fetch?: typeof fetch;
}

export function buildServer(
  config: Config,
  deps: ServerDeps,
  options: FastifyServerOptions = {},
): FastifyInstance {
  const app = Fastify(options);

  app.get("/health", () => ({ status: "ok", network: config.NETWORK }));

  const { X_OAUTH_CLIENT_ID: clientId, X_OAUTH_CLIENT_SECRET: clientSecret } = config;
  const x =
    (config.X_LINK_ENABLED || config.X_BOT_LIVE) && clientId && clientSecret
      ? new XIdentity(
          { clientId, clientSecret },
          `${config.PUBLIC_APP_URL}/api/auth/x/callback`,
          deps.fetch,
        )
      : null;

  // Public data: the dashboard names this account in the owner's rules.
  const operator = config.OPERATOR_SECRET_KEY
    ? Keypair.fromSecret(config.OPERATOR_SECRET_KEY).publicKey()
    : null;
  app.get("/bot", () => ({
    handle: config.X_BOT_HANDLE,
    operator,
    canLinkX: x !== null,
    live: config.X_BOT_LIVE,
  }));

  registerAuth(app, {
    auth: new AuthStore(deps.db, deps.now),
    accounts: new OrderStore(deps.db, deps.now),
    x,
    appUrl: config.PUBLIC_APP_URL,
    allowedHandles: config.X_ALLOWED_HANDLES,
  });
  return app;
}
