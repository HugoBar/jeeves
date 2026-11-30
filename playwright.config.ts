import { defineConfig } from "@playwright/test";

// `pnpm screenshots` takes every page at 375px and 1280px wide on a production
// build, and compares each with the saved set pixel for pixel. `pnpm
// screenshots --update-snapshots` saves the set. Never against `next dev`,
// whose CSS order can differ. Screenshots stay out of git.
//
// It always runs on its own `jeeves_screenshots` database, never the one in
// DATABASE_URL, so both sets see the same data and real rows are never touched.
// Make it once: create the database, then run `scripts/migrate.mjs` and
// `scripts/seed-dev.mjs` with DATABASE_URL pointing at it. Take both sets on
// the same day, as the seed dates Meals from today.
const port = 3100;

try {
  process.loadEnvFile();
} catch {
  // No .env: DATABASE_URL comes from the environment, or the default below.
}
const databaseUrl = new URL(process.env.DATABASE_URL ?? "postgres://jeeves:jeeves@localhost:5432/jeeves");
databaseUrl.pathname = "/jeeves_screenshots";

export default defineConfig({
  testDir: "screenshots",
  snapshotPathTemplate: ".screenshots/saved/{projectName}/{arg}{ext}",
  outputDir: ".screenshots/results",
  reporter: "list",
  // One page at a time, so a slow build machine doesn't time out.
  workers: 1,
  use: {
    baseURL: `http://localhost:${port}`,
    serviceWorkers: "block",
  },
  expect: {
    // Chromium's anti-aliasing on rounded corners can shift a pixel by a
    // shade or two between runs. The threshold lets only that through: any
    // real change of color, size or place still fails.
    toHaveScreenshot: { maxDiffPixels: 0, threshold: 0.02, animations: "disabled" },
  },
  projects: [
    { name: "phone", use: { viewport: { width: 375, height: 812 } } },
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: `node --env-file-if-exists=.env scripts/db-up.mjs && next build && next start -p ${port}`,
    url: `http://localhost:${port}/more`,
    env: { DATABASE_URL: databaseUrl.href },
    timeout: 600_000,
    reuseExistingServer: false,
  },
});
