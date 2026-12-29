/**
 * Brings the cloud database to the current schema. Usage, with POSTGRES_URL in the environment:
 * pnpm migrate:cloud. Running it again changes nothing.
 */
import { connect } from "./connect.ts";
import { migrate, schemaVersion } from "./migrate.ts";

const sql = connect(process.env.POSTGRES_URL ?? "");
try {
  const before = await schemaVersion(sql);
  await migrate(sql);
  process.stdout.write(
    `Schema version: ${String(before)} -> ${String(await schemaVersion(sql))}\n`,
  );
} finally {
  await sql.end();
}
