/** Apply production migrations before integration suites; no DATABASE_URL means no setup. */
import { fileURLToPath } from "node:url";

import pg from "pg";

import { loadMigrations, migrate } from "./migrate.js";

export default async function setup(): Promise<void> {
  const url = process.env["DATABASE_URL"];
  if (url === undefined || url === "") return;
  const client = new pg.Client({ connectionString: url, application_name: "migrate (vitest)" });
  await client.connect();
  try {
    await migrate(
      client,
      loadMigrations(fileURLToPath(new URL("../../../migrations", import.meta.url))),
    );
  } finally {
    await client.end();
  }
}
