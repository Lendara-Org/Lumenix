import { loadConfig } from "./config.ts";
import { buildServer } from "./server.ts";

const config = loadConfig(process.env);
const app = buildServer(config, { logger: true });

await app.listen({ port: config.PORT, host: "127.0.0.1" });
