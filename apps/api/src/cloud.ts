import type { IncomingMessage, ServerResponse } from "node:http";
import type { Sql } from "postgres";
import { TESTNET } from "@peep/stellar";
import { loadConfig } from "./config.ts";
import { buildServer } from "./server.ts";
import { backend } from "./pg/auth.ts";
import { connect } from "./pg/connect.ts";
import { registerJobs } from "./pg/jobs.ts";
import { schemaVersion } from "./pg/migrate.ts";

export function createCloud(sql: Sql, env: NodeJS.ProcessEnv) {
  const c = loadConfig(env);
  if (!c.PUBLIC_APP_URL.startsWith("https://")) throw new Error("Public HTTPS origin required");
  const now = () => Math.floor(Date.now() / 1000);
  const app = buildServer(
    c,
    {
      now,
      backend: backend(sql, now),
      operator: TESTNET.operator,
      workerMode: () => (c.X_BOT_LIVE ? "execute" : "monitor"),
      // Version 1 works too, without payments, so a deploy never has to wait for the migration.
      healthy: async () => [1, 2].includes((await schemaVersion(sql)) ?? 0),
      rateLimit: async () => {
        const minute = Math.floor(now() / 60);
        const [row] =
          await sql`WITH expired AS (DELETE FROM peep.rate_limit WHERE bucket<${minute - 1})
 INSERT INTO peep.rate_limit VALUES(${minute},1) ON CONFLICT(bucket)
 DO UPDATE SET requests=peep.rate_limit.requests+1 RETURNING requests<=60 AS allowed`;
        return row?.allowed === true;
      },
    },
    { bodyLimit: 8192, logger: false },
  );
  app.setErrorHandler((error, _request, reply) => {
    const status = error instanceof Error && "statusCode" in error ? error.statusCode : undefined;
    if (typeof status === "number" && status >= 400 && status < 500)
      return reply.code(status).send({ error: "BAD_REQUEST" });
    return reply.code(503).send({ error: "UNAVAILABLE" });
  });
  app.setNotFoundHandler((_, reply) => reply.code(404).send({ error: "NOT_FOUND" }));
  registerJobs(app, sql, c, now, env.CRON_SECRET ?? "");
  return app;
}

export function apiPath(url: string) {
  const current = new URL(url, "https://localhost");
  const path =
    current.pathname === "/api/peep"
      ? current.searchParams.get("__path")
      : current.pathname.slice(5);
  current.searchParams.delete("__path");
  if (!current.pathname.startsWith("/api/") || !path || !/^[a-z/]+$/.test(path)) return "/missing";
  return "/" + path + current.search;
}

let instance: ReturnType<typeof createCloud> | undefined;
export async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    instance ??= createCloud(connect(process.env.POSTGRES_URL ?? ""), process.env);
    await instance.ready();
    req.url = apiPath(req.url ?? "/");
    instance.server.emit("request", req, res);
  } catch {
    res.writeHead(503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "UNAVAILABLE" }));
  }
}
