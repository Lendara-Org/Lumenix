import type { DatabaseSync } from "node:sqlite";
import { StellarPayments } from "@peep/stellar";
import { rpc, StrKey } from "@stellar/stellar-sdk";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.ts";
import { xDirectory } from "./identity.ts";
import { registerPayments } from "./routes.ts";

// Local pilot only. Neither the simulator nor the cloud entry point calls this.
export function configurePayments(
  app: FastifyInstance,
  config: Config,
  db: DatabaseSync,
  now: () => number,
  env: NodeJS.ProcessEnv,
) {
  if (env.P2P_ENABLED !== "true") return;
  const {
    X_OAUTH_CLIENT_ID: clientId,
    X_OAUTH_CLIENT_SECRET: clientSecret,
    PUBLIC_APP_URL: site,
  } = config;
  const bearer = env.P2P_X_BEARER;
  const wallets = (env.P2P_PILOT_WALLETS ?? "").split(",").map((w) => w.trim());
  if (
    config.WORKER_ENABLED ||
    config.X_BOT_LIVE ||
    site !== "http://127.0.0.1:5173" ||
    !clientId ||
    !clientSecret ||
    !bearer ||
    wallets.some((w) => !StrKey.isValidEd25519PublicKey(w))
  )
    throw new Error("Invalid local payment pilot");
  let users: Map<string, string>;
  try {
    users = new Map(
      Object.entries(z.record(z.string(), z.string()).parse(JSON.parse(env.P2P_X_ACCOUNTS ?? ""))),
    );
  } catch {
    throw new Error("Invalid payment directory");
  }
  registerPayments(app, {
    db,
    now,
    site,
    users,
    allowedHandles: config.X_ALLOWED_HANDLES,
    pilotWallets: new Set(wallets),
    directory: xDirectory({ clientId, clientSecret }, bearer, site),
    network: new StellarPayments(new rpc.Server(config.STELLAR_RPC_URL), now),
  });
}
