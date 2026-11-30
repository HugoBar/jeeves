// @vitest-environment happy-dom
import { act, createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { confirmMealsAsPlannedAction, skipMealAction } from "../planner/actions";
import type { PlannerMeal, SlotPickers } from "../planner/meal-card";
import { NeedsConfirmation } from "./needs-confirmation";
import { textsOf, mountRoot, sampleMeal, sampleSlot } from "@/app/ui-test-helpers";

const page = mountRoot();

// The server actions, so their answers can be chosen and what the page sends
// read back. The rest are the Confirm sheet's and the slot picker's.
vi.mock("../planner/actions", () => ({
  confirmMealsAsPlannedAction: vi.fn(),
  confirmMealAction: vi.fn(),
  skipMealAction: vi.fn(),
  fillMealSlotAction: vi.fn(),
  emptyMealSlotAction: vi.fn(),
  removeMealSlotAction: vi.fn(),
  setMealSlotCategoryAction: vi.fn(),
}));
const confirmAll = vi.mocked(confirmMealsAsPlannedAction);

// Where the page sends the viewer.
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
const skip = vi.mocked(skipMealAction);

// Thursday 29 Oct 2026, mid-morning, for the viewer.
const today = "2026-10-29";
vi.mock("../viewer-clock", () => ({
  useViewerNow: () => ({ date: "2026-10-29", hour: "10:00" }),
  viewerToday: () => "2026-10-29",
}));

const pickers: SlotPickers = { slotCategories: [], slotFoods: { recipes: [], products: [] } };

const slot = (label: string, portions: number) =>
  sampleSlot({ id: `slot-${label}`, food: { content: "recipe", id: label, label, portions, archived: false } });

const meal = (id: string, date: string, name: string, overrides: Partial<PlannerMeal> = {}) =>
  sampleMeal({ id, date, name, hour: "19:30", mealTypeLabel: "Dinner", slots: [slot(name, 4)], ...overrides });

const friedRice = meal("fried-rice", "2026-10-27", "Fried rice");
const paella = meal("paella", "2026-10-28", "Paella");

const render = (meals: PlannerMeal[]) =>
  page.render(createElement(NeedsConfirmation, { meals, mealTypes: [], templates: [], archivedSlotCategories: [], ...pickers }));

beforeEach(() => {
  confirmAll.mockReset().mockResolvedValue([]);
  replace.mockReset();
  skip.mockReset().mockResolvedValue(null);
});

const cards = () => [...page.container.querySelectorAll<HTMLElement>("article.meal-card")];
const buttonIn = (scope: Element, name: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === name)!;
const press = async (button: HTMLButtonElement) => {
  await act(async () => button.click());
};

describe("the Needs confirmation page", () => {
  it("lists each Unconfirmed Meal under Confirm all, with its day and buttons", () => {
    render([paella, friedRice]);
    expect(page.container.textContent).not.toContain("Since 03:00");
    expect(textsOf("h1")).toEqual(["Needs confirmation"]);
    expect(buttonIn(page.container, "Confirm all 2 as planned")).toBeDefined();
    expect(page.container.textContent).toContain("Takes their food from Stock, as planned.");
    expect(textsOf(".meal-card-eyebrow")).toEqual(["Tue 27 Oct · Dinner · 19:30", "Wed 28 Oct · Dinner · 19:30"]);
    expect(textsOf(".meal-card-name")).toEqual(["Fried rice", "Paella"]);
    for (const card of cards()) {
      expect(card.textContent).toContain("Unconfirmed");
      expect(card.querySelector(".slot-row-amount")!.textContent).toBe("4 portions");
      expect([...card.querySelectorAll(".meal-card-foot button")].map((button) => button.textContent)).toEqual([
        "Confirm as planned",
        "Edit",
        "Skip",
      ]);
    }
  });

  it("Confirms one Meal as planned, or Skips it, on its own", async () => {
    render([friedRice, paella]);
    await press(buttonIn(cards()[0]!, "Confirm as planned")!);
    expect(confirmAll).toHaveBeenCalledWith(["fried-rice"], today);
    await press(buttonIn(cards()[1]!, "Skip")!);
    expect(skip).toHaveBeenCalledWith("paella", today);
  });

  it("opens the Confirm sheet from Edit, to change the slots first", async () => {
    render([friedRice]);
    await press(buttonIn(cards()[0]!, "Edit")!);
    const sheet = page.container.querySelector("dialog.confirm-sheet")!;
    expect(sheet.querySelector(".confirm-slot-list")!.textContent).toContain("Fried rice");
  });

  it("says all is caught up once nothing is left", () => {
    render([meal("done", "2026-10-27", "Fried rice", { status: "confirmed" })]);
    expect(textsOf("h1")).toEqual(["Needs confirmation"]);
    expect(textsOf(".caught-up strong")).toEqual(["All caught up"]);
    expect(page.container.textContent).toContain(
      "Every past Meal is Confirmed or Skipped. The badge is gone until tomorrow at 03:00.",
    );
    expect(page.container.querySelector<HTMLAnchorElement>(".caught-up a")!.textContent).toBe("Back to the Planner");
    expect(cards()).toEqual([]);
  });

  it("after Confirm all refuses one, shows how many it Confirmed and only the refused Meal", async () => {
    const riceBowl = meal("rice-bowl", "2026-10-27", "Rice bowl");
    confirmAll.mockResolvedValue([{ mealId: "rice-bowl", refusal: { ok: false, error: "notConfirmable" } }]);
    render([riceBowl, friedRice, paella]);
    await press(buttonIn(page.container, "Confirm all 3 as planned")!);
    expect(confirmAll.mock.calls[0]![0].toSorted()).toEqual(["fried-rice", "paella", "rice-bowl"]);
    // The server would drop the two Confirmed ones; the page keeps the result either way.
    render([riceBowl]);
    expect(page.container.textContent).toContain("This Meal was not Confirmed. The others were.");
    expect(textsOf(".needs-confirmation-done")).toEqual(["2 Meals Confirmed"]);
    expect(textsOf(".banner-error")).toEqual([
      "Rice bowl was not Confirmed: This Meal can no longer be Confirmed. Reload the planner and try again.",
    ]);
    expect(textsOf(".meal-card-name")).toEqual(["Rice bowl"]);
    expect(buttonIn(page.container, "Confirm all 1 as planned")).toBeUndefined();
  });
});

// Thursday 29 Oct is in the week of 26 Oct, so Meals from 19-25 Oct must be
// resolved first.
describe("the Close last week screen", () => {
  const tuesday = meal("tuesday", "2026-10-20", "Tacos");
  const sunday = meal("sunday", "2026-10-25", "Dinner at Ana's", { untracked: true, slots: [] });

  it("names last week and how many Meals it still has", () => {
    render([sunday, tuesday]);
    expect(textsOf(".needs-confirmation-eyebrow")).toEqual(["Last week · 19–25 Oct"]);
    expect(textsOf("h1")).toEqual(["Close last week"]);
    expect(textsOf(".needs-confirmation-head > h1 + p")).toEqual([
      "Last week still has 2 Unconfirmed Meals. Confirm or skip them to carry on.",
    ]);
    expect(page.container.querySelector("a.back-link")).toBeNull();
  });

  it("says Untracked Meals stay Untracked, on Confirm all and on their card", () => {
    render([sunday, tuesday]);
    expect(buttonIn(page.container, "Confirm all 2 as planned")).toBeDefined();
    expect(textsOf(".needs-confirmation-all p")).toEqual(["Untracked Meals stay Untracked: nothing leaves Stock for them."]);
    const [tacos, ana] = cards();
    expect(ana!.textContent).toContain("Unconfirmed · Untracked");
    expect(textsOf(".needs-confirmation-untracked")).toEqual(["Untracked: confirming takes nothing from Stock."]);
    expect(tacos!.querySelector(".needs-confirmation-untracked")).toBeNull();
    expect([...ana!.querySelectorAll(".meal-card-foot button")].map((button) => button.textContent)).toEqual([
      "Confirm as planned",
      "Edit",
      "Skip",
    ]);
  });

  it("says it stays until last week is closed", () => {
    render([tuesday]);
    expect(textsOf(".needs-confirmation-stays")).toEqual(["This screen stays until last week is closed."]);
  });

  it("goes to the Planner once last week is closed", () => {
    render([tuesday]);
    expect(replace).not.toHaveBeenCalled();
    render([{ ...tuesday, status: "confirmed" }, meal("wednesday", "2026-10-28", "Paella")]);
    expect(replace).toHaveBeenCalledWith("/planner");
  });

  it("keeps the Needs confirmation page's own wording", () => {
    render([meal("wednesday", "2026-10-28", "Paella", { untracked: true })]);
    expect(textsOf(".needs-confirmation-all p")).toEqual(["Takes their food from Stock, as planned."]);
    expect(page.container.querySelector(".needs-confirmation-untracked")).toBeNull();
    expect(page.container.querySelector(".needs-confirmation-stays")).toBeNull();
    expect(page.container.querySelector(".needs-confirmation-eyebrow")).toBeNull();
  });
});
