// Next calls register() once when the server starts and waits for it before
// serving requests. In production it applies pending migrations first, so the
// Docker image needs no separate migration step. `pnpm dev` leaves this to
// `pnpm db:migrate`.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;

  // Imported here so the Edge build of this file never sees Node-only code.
  const { migrateAtStart } = await import("./instrumentation-node");
  await migrateAtStart();
}
