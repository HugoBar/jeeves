import { applyMigrations } from "@/db/migrate.mjs";

// Exits rather than throws, so `docker compose logs app` shows the error, the
// app never serves requests, and the container restarts to try again.
export async function migrateAtStart() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set; Jeeves will not start.");
    process.exit(1);
    return; // Reached only when a test stubs process.exit.
  }

  try {
    await applyMigrations(url);
  } catch (error) {
    console.error("Migrations failed; Jeeves will not start.", error);
    process.exit(1);
  }
}
