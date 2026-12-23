/**
 * Integration test setup: runs for each test file (via setupFiles in vitest.config.ts).
 * Applies the drizzle migrations once, so tests get the exact production schema, then empties
 * every table before each test.
 */
import { beforeAll, beforeEach } from "vitest";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";

// Must use the same URL as db/index.ts (set via DATABASE_URL in vitest.config.ts)
// so we operate on the same shared in-memory DB instance.
const client = createClient({ url: "file::memory:?cache=shared" });
const db = drizzle(client);

async function forEachTable(statement: (table: string) => string) {
  const { rows } = await client.execute(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  await client.execute("PRAGMA foreign_keys = OFF");
  for (const row of rows) await client.execute(statement(`"${row.name}"`));
  await client.execute("PRAGMA foreign_keys = ON");
}

beforeAll(async () => {
  await forEachTable((table) => `DROP TABLE IF EXISTS ${table}`);
  await migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await forEachTable((table) => `DELETE FROM ${table}`);
});
