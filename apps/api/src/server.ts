import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { Config } from "./config.ts";

export function buildServer(config: Config, options: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(options);

  app.get("/health", () => ({ status: "ok", network: config.NETWORK }));

  return app;
}
