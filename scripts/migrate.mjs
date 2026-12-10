// Applies pending migrations from ./drizzle to DATABASE_URL (`pnpm db:migrate`).
// The app does the same on its own at start in production (src/instrumentation.ts).
import { applyMigrations } from "../src/db/migrate.mjs";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

await applyMigrations(url);
console.log("Migrations applied.");
