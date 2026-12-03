// Shared setup for UI tests.
//
// New UI tests read the page through the DOM: mark the file
// `// @vitest-environment happy-dom`, call `mountRoot()` once at the top, render
// into it, then find elements with `querySelector` and read them with
// `elementText`. Older tests match regular expressions on the HTML from
// `renderToStaticMarkup`, read with `markupText`; move a test over to the DOM
// when it is touched for another reason.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach } from "vitest";
import type { PlannerMeal, PlannerMealSlot } from "../planner/_components/meal-card/meal-card";

// The text a person reads in an element, with runs of whitespace as one space.
export const elementText = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/g, " ").trim() ?? "";

// The exact text of every element that matches `selector`, in page order: on
// the whole page, or only inside `within`.
export const textsOf = (selector: string, within: ParentNode = document) =>
  [...within.querySelectorAll(selector)].map((element) => element.textContent ?? "");

// The text a person reads in server-rendered HTML: tags dropped, the entities
// React escapes turned back into their characters, runs of whitespace as one space.
export const markupText = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

export type MountedRoot = {
  // The element the page renders into, a fresh one for each test.
  readonly container: HTMLDivElement;
  readonly root: Root;
  // Renders the page and lets React finish the updates it starts.
  render: (page: ReactNode) => void;
};

// A React root in the document for each test, unmounted after it. Call once at
// the top of a happy-dom test file, before any beforeEach that renders.
export function mountRoot(): MountedRoot {
  // React only flushes updates inside act() when told it runs in a test.
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  let container: HTMLDivElement | undefined;
  let root: Root | undefined;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root!.unmount());
    container!.remove();
  });

  const current = () => {
    if (!container || !root) throw new Error("mountRoot's root only exists while a test runs");
    return { container, root };
  };

  return {
    get container() {
      return current().container;
    },
    get root() {
      return current().root;
    },
    render: (page) => act(() => current().root.render(page)),
  };
}

// A Planner Meal slot: an empty Main Dish, unless the test says otherwise.
export const sampleSlot = (overrides: Partial<PlannerMealSlot> = {}): PlannerMealSlot => ({
  id: "slot-1",
  slotCategoryId: "main",
  slotCategoryLabel: "Main Dish",
  slotCategoryArchived: false,
  food: { content: "empty" },
  warnings: null,
  ...overrides,
});

// A planned Weekday Lunch with no slots, unless the test says otherwise.
export const sampleMeal = (overrides: Partial<PlannerMeal> = {}): PlannerMeal => ({
  id: "meal-1",
  date: "2026-11-03",
  hour: "12:30",
  createdAt: new Date("2026-10-20T10:00:00Z"),
  name: "Weekday Lunch",
  mealTypeLabel: "Lunch",
  mealTypeArchived: false,
  allowsLeftovers: true,
  status: "planned",
  untracked: false,
  repeats: null,
  series: null,
  slots: [],
  addsBack: [],
  takes: { ok: true, products: [] },
  ...overrides,
});
