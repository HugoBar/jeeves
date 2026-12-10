import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const applyMigrations = vi.fn<(url: string) => Promise<void>>();
vi.mock("@/db/migrate.mjs", () => ({ applyMigrations }));

const { register } = await import("./instrumentation");

describe("register (app start)", () => {
  beforeEach(() => {
    applyMigrations.mockReset().mockResolvedValue(undefined);
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgres://jeeves@db:5432/jeeves");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("applies pending migrations to DATABASE_URL in production", async () => {
    await register();

    expect(applyMigrations).toHaveBeenCalledExactlyOnceWith("postgres://jeeves@db:5432/jeeves");
  });

  it("leaves migrations to pnpm db:migrate in development", async () => {
    vi.stubEnv("NODE_ENV", "development");

    await register();

    expect(applyMigrations).not.toHaveBeenCalled();
  });

  it("does not migrate in the edge runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");

    await register();

    expect(applyMigrations).not.toHaveBeenCalled();
  });

  it("logs a failing migration and exits, so the app never serves requests", async () => {
    const failure = new Error('relation "meals" already exists');
    applyMigrations.mockRejectedValue(failure);
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});

    await register();

    expect(logError).toHaveBeenCalledWith("Migrations failed; Jeeves will not start.", failure);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("exits with a clear message when DATABASE_URL is not set", async () => {
    vi.stubEnv("DATABASE_URL", undefined);
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});

    await register();

    expect(applyMigrations).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith("DATABASE_URL is not set; Jeeves will not start.");
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});
