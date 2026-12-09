import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PlannerMeal, PlannerMealSlot, SlotWarnings } from "../meal-card/meal-card";
import { PlannerView } from "../../planner";
import { markupText, sampleMeal, sampleSlot } from "@/app/_helpers/ui-test-helpers";

type Props = ComponentProps<typeof PlannerView>;

// Thursday 29 Oct 2026: this week runs 26 Oct–1 Nov, next week 2–8 Nov.
const today = "2026-10-29";

const pickers: Props["pickers"] = {
  mealTypes: [],
  templates: [],
  slotCategories: [],
  archivedSlotCategories: [],
  slotFoods: { recipes: [], products: [] },
};

const render = (props: Partial<Props> = {}) =>
  renderToStaticMarkup(
    createElement(PlannerView, { today, week: "this", meals: [], pickers, onWeekChange: () => {}, ...props }),
  );

const meal = (overrides: Partial<PlannerMeal> = {}) => sampleMeal({ date: today, ...overrides });

describe("a slot on a Meal card", () => {
  const slot = (overrides: Partial<PlannerMealSlot> = {}) =>
    sampleSlot({ food: { content: "recipe", id: "salmon", label: "Grilled salmon", portions: 2, archived: false }, ...overrides });
  const rows = (mealOverrides: Partial<PlannerMeal>, ...slots: PlannerMealSlot[]) =>
    [...render({ meals: [meal({ ...mealOverrides, slots })] }).matchAll(/<li class="(slotRow[^"]*)"[^>]*>(.*?)<\/li>/g)];
  const row = (overrides: Partial<PlannerMealSlot> = {}, mealOverrides: Partial<PlannerMeal> = {}) => {
    const found = rows(mealOverrides, slot(overrides))[0]!;
    return { className: found[1]!, html: found[2]! };
  };
  const part = (markup: string, className: string) =>
    new RegExp(`<[a-z0-9]+ [^>]*class="${className}"[^>]*>(.*?)</(span|p|div)>`).exec(markup)?.[1];

  it("shows its Slot Category pill, its food, its Portions and a chevron", () => {
    const { html } = row();
    expect(markupText(part(html, "pill")!)).toBe("Main Dish");
    expect(markupText(part(html, "slotRowFood")!)).toBe("Grilled salmon");
    expect(markupText(part(html, "slotRowAmount")!)).toBe("2 portions");
    expect(html).toContain("slotRowChevron");
  });

  it.each([
    [1, "1 portion"],
    [1800, "1,800 portions"],
  ])("shows %i Portions as %s", (portions, expected) => {
    const { html } = row({ food: { content: "recipe", id: "salmon", label: "Grilled salmon", portions, archived: false } });
    expect(markupText(part(html, "slotRowAmount")!)).toBe(expected);
  });

  it.each([
    [250, "g" as const, "250 g"],
    [1800, "g" as const, "1,800 g"],
    [2, "pc" as const, "2 pc"],
  ])("shows a Product's quantity %i %s as %s", (quantity, defaultUnit, expected) => {
    const { html } = row({ food: { content: "product", id: "spinach", label: "Spinach", quantity, defaultUnit, archived: false } });
    expect(markupText(part(html, "slotRowFood")!)).toBe("Spinach");
    expect(markupText(part(html, "slotRowAmount")!)).toBe(expected);
  });

  it("shows Leftovers and that it deducts nothing", () => {
    const { html } = row({ food: { content: "leftovers" } });
    expect(markupText(part(html, "slotRowFood")!)).toBe("Leftovers");
    expect(markupText(part(html, "slotRowAmount")!)).toBe("Deducts nothing");
  });

  it("dashes an empty slot and says Not chosen yet", () => {
    const { className, html } = row({ food: { content: "empty" } });
    expect(className).toContain("slotRowDashed");
    expect(markupText(part(html, "slotRowAmount")!)).toBe("Not chosen yet");
    expect(part(html, "slotRowFood")).toBeUndefined();
    expect(row().className).not.toContain("slotRowDashed");
  });

  describe("its warnings", () => {
    // Worked out from the viewer's own first day still asked about, Monday
    // 19 Oct, the Monday of their last week.
    const stripsOf = (warnings: PlannerMealSlot["warnings"], date = today) =>
      [...row({ warnings }, { date }).html.matchAll(/<div class="slotStrip ([^"]*)"[^>]*>(.*?)<\/div>/g)].map(
        (strip) => ({ tone: strip[1], text: markupText(strip[2]!) }),
      );
    const strips = (warnings: SlotWarnings, date = today) => stripsOf([{ oldest: "2026-10-19", value: warnings }], date);
    const spinach = { name: "Spinach", amount: 100, defaultUnit: "g" as const };

    // The server can't know the viewer's date, so it sends the warnings for
    // each first day a viewer could still be asked about.
    it("shows those worked out from the viewer's own first day still asked about", () => {
      const fromEarlier = { shortfalls: [spinach], unprojectable: [] };
      expect(
        stripsOf([
          { oldest: "2026-10-12", value: fromEarlier },
          { oldest: "2026-10-19", value: null },
        ]),
      ).toEqual([]);
      expect(stripsOf([{ oldest: "2026-10-19", value: fromEarlier }])).toHaveLength(1);
    });

    it.each([
      ["today", today, "slotStripUrgent"],
      ["a day away", "2026-10-30", "slotStripUrgent"],
      ["two days away", "2026-10-31", "slotStripUpcoming"],
    ])("shows a Shortfall at the foot of the slot, for a Meal %s", (_case, date, tone) => {
      expect(strips({ shortfalls: [spinach], unprojectable: [] }, date)).toEqual([{ tone, text: "Short 100 g Spinach" }]);
    });

    it("shows each Product short of, with numbers as 1,800 g", () => {
      const rice = { name: "Basmati rice", amount: 1800, defaultUnit: "g" as const };
      expect(strips({ shortfalls: [spinach, rice], unprojectable: [] })[0]!.text).toBe(
        "Short 100 g Spinach Short 1,800 g Basmati rice",
      );
    });

    it("shows a Product that can't be projected as a grey strip", () => {
      expect(strips({ shortfalls: [], unprojectable: ["Olive oil"] })).toEqual([
        { tone: "slotStripNeutral", text: "Can't project Olive oil: its unit does not convert" },
      ]);
    });

    it("shows a Shortfall and a Product that can't be projected as two strips", () => {
      expect(strips({ shortfalls: [spinach], unprojectable: ["Olive oil"] }).map((strip) => strip.tone)).toEqual([
        "slotStripUrgent",
        "slotStripNeutral",
      ]);
    });
  });

  describe("with an Archived Slot Category", () => {
    const archived = { slotCategoryLabel: "Red Meat", slotCategoryArchived: true };
    const buttons = (html: string) => [...html.matchAll(/<button [^>]*>(.*?)<\/button>/g)].map((button) => markupText(button[1]!));

    it("strikes through and dashes its pill, and asks to pick another category", () => {
      const { className, html } = row(archived);
      expect(html).toMatch(/<span class="pill pill-archived">Red Meat<\/span>/);
      expect(className).toContain("slotRowDashed");
      expect(markupText(part(html, "slotRowArchivedNote")!)).toBe("Category archived - pick another");
      expect(buttons(html)).toEqual(["Pick another category"]);
    });

    it("shows its pill struck through on a Confirmed Meal, with nothing to pick", () => {
      const { html } = row(archived, { status: "confirmed" });
      expect(html).toContain("pill-archived");
      expect(html).not.toContain("slotRowArchivedNote");
      expect(buttons(html)).toEqual([]);
    });
  });

  describe("with an Archived Recipe or Product", () => {
    const product = { food: { content: "product" as const, id: "spinach", label: "Spinach", quantity: 250, defaultUnit: "g" as const, archived: true } };
    const recipe = { food: { content: "recipe" as const, id: "salmon", label: "Grilled salmon", portions: 2, archived: true } };

    it.each([
      ["today", today],
      ["on a later day", "2026-10-31"],
    ])("asks to pick another Product in a Meal %s, still opening the picker on a tap", (_case, date) => {
      const { className, html } = row(product, { date });
      expect(className).toContain("slotRowDashed");
      expect(markupText(part(html, "slotRowFood")!)).toBe("Spinach");
      expect(markupText(part(html, "slotRowArchivedNote")!)).toBe("Product archived - pick another");
      expect(/<button [^>]*class="slotRowMain"[^>]*>/.exec(html)?.[0]).toContain('aria-expanded="false"');
    });

    it("asks to pick another Recipe in a Meal today", () => {
      expect(markupText(part(row(recipe).html, "slotRowArchivedNote")!)).toBe("Recipe archived - pick another");
    });

    it("keeps it, tagged Archived, in a Meal whose day has passed", () => {
      const { className, html } = row(product, { date: "2026-10-28" });
      expect(className).not.toContain("slotRowDashed");
      expect(markupText(part(html, "slotRowFood")!)).toBe("Spinach Archived");
      expect(html).not.toContain("slotRowArchivedNote");
    });

    it("asks for another category first when that is Archived too", () => {
      const { html } = row({ ...recipe, slotCategoryLabel: "Red Meat", slotCategoryArchived: true });
      expect(markupText(part(html, "slotRowArchivedNote")!)).toBe("Category archived - pick another");
    });
  });

  it("opens the slot picker on a tap, on a Planned Meal", () => {
    const button = /<button [^>]*class="slotRowMain"[^>]*>/.exec(row().html)?.[0];
    expect(button).toContain('aria-expanded="false"');
  });

  it.each([
    ["a Confirmed Meal", { status: "confirmed" as const }],
    ["a Skipped Meal", { status: "skipped" as const }],
  ])("shows a slot on %s as it was, with nothing to tap", (_case, mealOverrides) => {
    const { html } = row({}, mealOverrides);
    expect(markupText(part(html, "pill")!)).toBe("Main Dish");
    expect(markupText(part(html, "slotRowFood")!)).toBe("Grilled salmon");
    expect(markupText(part(html, "slotRowAmount")!)).toBe("2 portions");
    expect(html).not.toMatch(/<button/);
    expect(html).not.toContain("slotRowChevron");
  });
});
