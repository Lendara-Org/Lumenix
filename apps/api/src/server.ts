import type { DatabaseSync } from "node:sqlite";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { assetAt, OwnerClient, TESTNET, trustedVault, vaultAsset } from "@peep/stellar";
import { requireTestnet } from "./runtime.ts";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { registerAuth } from "./auth/routes.ts";
import { AuthStore } from "./auth/store.ts";
import { XIdentity } from "./auth/x.ts";
import type { Config } from "./config.ts";
import type { Trial } from "./bot/trial.ts";
import { MentionStore } from "./bot/store.ts";
import { OrderStore } from "./orders/store.ts";

import type { AuthBackend } from "./persistence.ts";
export interface ServerDeps {
  trial?: Trial;
  workerMode?: () => "starting" | "monitor" | "execute";
  db?: DatabaseSync;
  backend?: AuthBackend;
  operator?: string;
  healthy?: () => Promise<boolean>;
  rateLimit?: () => Promise<boolean>;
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

  app.get("/health", async (_, reply) => {
    if (deps.healthy && !(await deps.healthy()))
      return reply.code(503).send({ status: "unavailable" });
    return { status: "ok", network: config.NETWORK };
  });

  if (deps.rateLimit)
    app.addHook("onRequest", async (request, reply) => {
      if (request.url.startsWith("/auth/") && !(await deps.rateLimit?.()))
        return reply.code(429).send({ error: "SLOW_DOWN" });
    });
  const trial = deps.trial;
  if (config.X_TRIAL_UNTIL && !trial) throw new Error("Missing trial guard");
  const { X_OAUTH_CLIENT_ID: clientId, X_OAUTH_CLIENT_SECRET: clientSecret } = config;
  const x =
    (config.X_LINK_ENABLED || config.X_BOT_LIVE) && clientId && clientSecret
      ? new XIdentity(
          { clientId, clientSecret },
          `${config.PUBLIC_APP_URL}/api/auth/x/callback`,
          trial ? trial.transport(deps.fetch ?? fetch) : deps.fetch,
        )
      : null;

  const canLink = (wallet: string) => !trial || trial.canLink(wallet);
  const local = (): AuthBackend => {
    if (!deps.db) throw new Error("Missing storage");
    const usage = new MentionStore(deps.db, deps.now);
    const auth = new AuthStore(deps.db, deps.now);
    const accounts = new OrderStore(deps.db, deps.now);
    return {
      auth,
      accounts,
      payments: () => true,
      reserveIdentity: () => {
        if (!trial) usage.reserve("identity", 1, 32);
      },
      link: (token, state, wallet, id, vault, gen, handle) => {
        accounts.linkVault(
          wallet,
          id,
          vault,
          gen,
          handle,
          () => canLink(wallet) && auth.finishXLogin(token, state),
        );
      },
    };
  };
  const backend = deps.backend ?? local();
  // Public data: the dashboard names this account in the owner's rules.
  const operator = config.OPERATOR_SECRET_KEY
    ? Keypair.fromSecret(config.OPERATOR_SECRET_KEY).publicKey()
    : (deps.operator ?? null);
  app.get("/bot", async () => ({
    // The dashboard works without payments, so a database problem only hides them.
    payments: await Promise.resolve()
      .then(() => backend.payments())
      .catch(() => false),
    handle: config.X_BOT_HANDLE,
    operator,
    canLinkX: x !== null && (!trial || trial.canLink()),
    live: trial ? trial.live() : config.X_BOT_LIVE && deps.workerMode?.() === "execute",
    ...(trial?.live() && { trialUntil: config.X_TRIAL_UNTIL }),
  }));

  app.get("/worker", () => ({ mode: deps.workerMode?.() ?? "disabled" }));
  registerAuth(app, {
    ...backend,
    canLink,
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
          vaultAsset(vault) !== assetAt(owner, id) ||
          !vault.policy?.enabled ||
          operator !== TESTNET.operator ||
          vault.policy.validUntil < BigInt(deps.now()) ||
          vault.policy.operator !== operator
        )
          throw new Error("Cannot authorize wallet");
        return vault.generation;
      }),

    x,
    appUrl: config.PUBLIC_APP_URL,
    allowedHandles: config.X_ALLOWED_HANDLES,
  });
  return app;
}
