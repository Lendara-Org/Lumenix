import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadConfig } from "../config.ts";
import { openDatabase } from "../database.ts";
import { buildServer } from "../server.ts";
import { registerPayments } from "./routes.ts";
import { Simulator, demoIds } from "./simulator.ts";

process.umask(0o077);
const escrow = process.argv.includes("--escrow");
const check = process.argv.includes("--check");
const port = (escrow ? 5192 : 5190) + (check ? 1 : 0);
const site = "http://127.0.0.1:" + String(port);
const now = () => Math.floor(Date.now() / 1000);
const config = loadConfig({
  NETWORK: process.env.NETWORK,
  PUBLIC_APP_URL: site,
  X_ALLOWED_HANDLES: [...demoIds.keys()].join(","),
  DATABASE_PATH: "data/payments-demo-" + String(port) + ".db",
});
const db = openDatabase(escrow || check ? ":memory:" : config.DATABASE_PATH);
const sim = new Simulator(db, now);
const root = resolve(
  import.meta.dirname,
  escrow ? "../../../web/escrow-preview/dist" : "../../../web/payments-preview/dist",
);
const index = readFileSync(join(root, "index.html"));
const app = buildServer(
  config,
  { db, now },
  {
    rewriteUrl: (req) => (req.url ?? "/").replace(/^\/api\//, "/"),
  },
);
app.addHook("onRequest", async (req, reply) => {
  if (req.headers.host !== new URL(site).host) return reply.code(403).send();
  // Cookies are shared across loopback ports. Never overwrite the normal Peep session.
  const cookie = req.headers.cookie
    ?.split(/;\s*/)
    .find((v) => v.startsWith("peep_demo_" + String(port) + "="));
  req.raw.headers.cookie = cookie?.replace(/^peep_demo_\d+=/, "peep_session=") ?? "";
  void reply
    .header(
      "Content-Security-Policy",
      "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    )
    .header("Referrer-Policy", "no-referrer");
});
app.addHook("onSend", async (_, reply, body) => {
  const c = reply.getHeader("Set-Cookie");
  if (typeof c === "string")
    void reply.header("Set-Cookie", c.replace(/^peep_session=/, "peep_demo_" + String(port) + "="));
  return body;
});
registerPayments(app, {
  db,
  now,
  site,
  users: demoIds,
  allowedHandles: config.X_ALLOWED_HANDLES,
  network: sim,
  directory: sim,
  demo: sim,
});
const home = escrow ? "/escrow" : "/payments";
if (escrow) {
  const { registerEscrow } = await import("./escrow.ts");
  registerEscrow(app, { db, now, site, sim });
  app.get("/escrow", (_, reply) => reply.type("text/html").send(index));
}
app.get("/", (_, reply) => reply.redirect(home));
app.get("/payments", (_, reply) => reply.type("text/html").send(index));
app.get("/favicon.svg", (_, reply) =>
  reply.type("image/svg+xml").send(readFileSync(join(root, "favicon.svg"))),
);
const types = new Map([
  ["js", "text/javascript"],
  ["css", "text/css"],
  ["woff2", "font/woff2"],
  ["woff", "font/woff"],
]);
app.get<{ Params: { file: string } }>("/assets/:file", (req, reply) => {
  const file = req.params.file;
  const mime = types.get(file.split(".").pop() ?? "");
  if (!mime || !/^[-\w]+\.\w+$/.test(file)) return reply.code(404).send();
  return reply.type(mime).send(readFileSync(join(root, "assets", file)));
});
app.addHook("onClose", (_, done) => {
  db.close();
  done();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close());
await app.listen({ host: "127.0.0.1", port });
process.stdout.write("Peep · " + site + home + "\n");
