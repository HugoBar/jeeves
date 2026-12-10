// Applies pending migrations from ./drizzle. Plain JavaScript so that
// scripts/migrate.mjs (`pnpm db:migrate`) can run it under Node without a
// build step; the app runs it at start from src/instrumentation.ts.
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

/** @param {string} url */
export async function applyMigrations(url) {
  // Silences Postgres notices: on every start they are only "already exists, skipping".
  const client = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  } finally {
    await client.end();
  }
}
