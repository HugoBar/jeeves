// @vitest-environment happy-dom
import { act, createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "@/strings";
import { isDatabaseReachable } from "./_helpers/database-status";
import ErrorPage from "./error";
import { mountRoot } from "@/app/_helpers/ui-test-helpers";

const page = mountRoot();

// The server's answer to "is the database there?", chosen per test.
vi.mock("./_helpers/database-status", () => ({ isDatabaseReachable: vi.fn() }));
const reachable = vi.mocked(isDatabaseReachable);

// Outside Next.js there is no router for Link, and only its address matters here.
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    createElement("a", { href, ...props }, children),
}));

const serverError = Object.assign(new Error(""), { digest: "1234567890" });

let retry: ReturnType<typeof vi.fn<() => void>>;

// Renders the page, then lets the database check answer.
const render = async () => {
  await act(async () => page.root.render(createElement(ErrorPage, { error: serverError, retry })));
};
const heading = () => page.container.querySelector("h1")?.textContent;
const body = () => page.container.querySelector(".page-notice > p")?.textContent;

beforeEach(() => {
  reachable.mockReset();
  retry = vi.fn<() => void>();
});

describe("the error page, once it has asked about the database", () => {
  it("says the database can't be reached when it can't", async () => {
    reachable.mockResolvedValue(false);
    await render();
    expect(heading()).toBe(t("error.databaseTitle"));
    expect(body()).toBe(t("error.databaseBody"));
  });

  it("says something went wrong when the database is there", async () => {
    reachable.mockResolvedValue(true);
    await render();
    expect(heading()).toBe(t("error.title"));
    expect(body()).toBe(t("error.body"));
  });

  it("says something went wrong when the check itself fails", async () => {
    reachable.mockRejectedValue(new Error("network"));
    await render();
    expect(heading()).toBe(t("error.title"));
  });

  it("keeps Try again, Back to the Planner and the reference when the database is down", async () => {
    reachable.mockResolvedValue(false);
    await render();
    const tryAgain = [...page.container.querySelectorAll("button")].find((b) => b.textContent === t("error.tryAgain"));
    act(() => tryAgain?.click());
    expect(retry).toHaveBeenCalledOnce();
    expect(page.container.querySelector('a[href="/planner"]')?.textContent).toBe(t("error.backToPlanner"));
    expect(page.container.textContent).toContain(t("error.reference", { digest: "1234567890" }));
  });
});
