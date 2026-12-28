import type { DatabaseSync } from "node:sqlite";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { OwnerClient, TESTNET, trustedVault } from "@peep/stellar";
import { requireTestnet } from "./runtime.ts";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { registerAuth } from "./auth/routes.ts";
import { AuthStore } from "./auth/store.ts";
import { XIdentity } from "./auth/x.ts";
import type { Config } from "./config.ts";
import { MentionStore } from "./bot/store.ts";
import { OrderStore } from "./orders/store.ts";

export interface ServerDeps {
  db: DatabaseSync;
  /** Unix seconds. */
  now: () => number;
  /** Reaches X. Tests replace it. */
  fetch?: typeof fetch;
  generation?: (wallet: string, vault: string) => Promise<number>;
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

  const usage = new MentionStore(deps.db, deps.now);
  registerAuth(app, {
    reserveIdentity: () => {
      usage.reserve("identity", 1, 32);
    },
    generation:
      deps.generation ??
      (async (owner, id) => {
        const server = new rpc.Server(config.STELLAR_RPC_URL);
        await requireTestnet(server);
        const [vault, account] = await Promise.all([
          new OwnerClient(server).readVault(id),
          server.getAccountEntry(owner),
        ]);
        const [master = 0, ...thresholds] = account.thresholds.value;
        if (
          master < Math.max(1, ...thresholds) ||
          !trustedVault(vault, owner) ||
          !vault.policy?.enabled ||
          operator !== TESTNET.operator ||
          vault.policy.validUntil < BigInt(deps.now()) ||
          vault.policy.operator !== operator
        )
          throw new Error("Cannot authorize wallet");
        return vault.generation;
      }),
    auth: new AuthStore(deps.db, deps.now),
    accounts: new OrderStore(deps.db, deps.now),
    x,
    appUrl: config.PUBLIC_APP_URL,
    allowedHandles: config.X_ALLOWED_HANDLES,
  });
  return app;
}
