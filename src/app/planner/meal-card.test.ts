import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MealMenuList, type PlannerMeal } from "./meal-card";
import { PlannerView } from "./planner";
import { markupText } from "@/app/ui-test-helpers";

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

const meal = (overrides: Partial<PlannerMeal> = {}): PlannerMeal => ({
  id: "meal-1",
  date: today,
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

describe("a Meal card", () => {
  const cards = (html: string) => [...html.matchAll(/<article [^>]*class="([^"]*meal-card[^"]*)"[^>]*>(.*?)<\/article>/g)];
  const card = (overrides: Partial<PlannerMeal> = {}) => cards(render({ meals: [meal(overrides)] }))[0]!;
  const part = (markup: string, className: string) =>
    new RegExp(`<[a-z0-9]+ [^>]*class="${className}"[^>]*>(.*?)</`).exec(markup)?.[1];

  it("shows its Meal Type and hour above its name", () => {
    const html = card()[2]!;
    expect(markupText(part(html, "meal-card-eyebrow")!)).toBe("Lunch · 12:30");
    expect(markupText(part(html, "meal-card-name")!)).toBe("Weekday Lunch");
  });

  // Untracked is set on the Meal form.
  it.each([[false], [true]])("has no Mark or Unmark Untracked button (untracked: %s)", (untracked) => {
    expect(markupText(card({ untracked })[2]!)).not.toMatch(/Mark Untracked|Unmark Untracked/);
  });

  it("shows its Meal Type as its name when it has none", () => {
    expect(markupText(part(card({ name: null })[2]!, "meal-card-name")!)).toBe("Lunch");
  });

  it("keeps showing an Archived Meal Type's name", () => {
    const html = card({ name: null, mealTypeArchived: true })[2]!;
    expect(markupText(part(html, "meal-card-eyebrow")!)).toBe("Lunch · 12:30");
    expect(markupText(part(html, "meal-card-name")!)).toBe("Lunch");
  });

  it("shows a day's Meals by hour, earliest first", () => {
    const html = render({
      meals: [
        meal({ id: "dinner", hour: "19:30", name: "Dinner" }),
        meal({ id: "breakfast", hour: "08:00", name: "Breakfast" }),
        meal({ id: "lunch", hour: "12:30", name: "Lunch" }),
      ],
    });
    expect(cards(html).map((found) => markupText(part(found[2]!, "meal-card-name")!))).toEqual(["Breakfast", "Lunch", "Dinner"]);
  });

  describe("its status", () => {
    const status = (overrides: Partial<PlannerMeal>) => {
      const found = /<p class="meal-status ([^"]*)">(.*?)<\/p>/.exec(card(overrides)[2]!);
      return found && { className: found[1], icon: found[2]!.includes("<svg"), text: markupText(found[2]!) };
    };

    it.each([
      [{ status: "confirmed" as const }, "Confirmed"],
      [{ status: "confirmed" as const, untracked: true }, "Confirmed · Untracked"],
      [{ untracked: true }, "Untracked"],
      [{ date: "2026-10-27" }, "Unconfirmed"],
      [{ date: "2026-10-27", untracked: true }, "Unconfirmed · Untracked"],
      [{ status: "skipped" as const }, "Skipped"],
    ])("shows %o as an icon and %s, never a pill", (overrides, expected) => {
      const shown = status(overrides)!;
      expect(shown.text).toBe(expected);
      expect(shown.icon).toBe(true);
      expect(shown.className).not.toMatch(/pill|tag/);
    });

    it("shows nothing for a Planned Meal", () => {
      expect(status({})).toBeNull();
    });
  });

  it("strikes through and greys a Skipped Meal's name", () => {
    expect(card({ status: "skipped" })[1]).toContain("meal-card-skipped");
    expect(card()[1]).not.toContain("meal-card-skipped");
  });

  it("tints an Unconfirmed Meal's card amber", () => {
    expect(card({ date: "2026-10-27" })[1]).toContain("meal-card-unconfirmed");
    expect(card({ date: "2026-10-27", untracked: true })[1]).toContain("meal-card-unconfirmed");
    expect(card()[1]).not.toContain("meal-card-unconfirmed");
  });

  it("doesn't say it came from a Meal Template", () => {
    expect(card()[2]).not.toMatch(/Template/);
  });

  describe("its foot", () => {
    const foot = (overrides: Partial<PlannerMeal>) => {
      const found = /<div class="meal-card-foot">(.*?)<\/div>/.exec(card(overrides)[2]!);
      return found && [...found[1]!.matchAll(/<button [^>]*>(.*?)<\/button>/g)].map((button) => markupText(button[1]!));
    };

    it("shows + Slot and Confirm on a Planned Meal dated today", () => {
      expect(foot({})).toEqual(["+ Slot", "Confirm"]);
    });

    it("shows only + Slot on a Meal dated after today", () => {
      expect(foot({ date: "2026-10-30" })).toEqual(["+ Slot"]);
    });

    it("shows Confirm or skip in place of Confirm on an Unconfirmed Meal", () => {
      expect(foot({ date: "2026-10-27" })).toEqual(["+ Slot", "Confirm or skip"]);
      expect(foot({ date: "2026-10-27", untracked: true })).toEqual(["+ Slot", "Confirm or skip"]);
    });

    it("isn't shown on a Confirmed or Skipped Meal", () => {
      expect(foot({ status: "confirmed" })).toBeNull();
      expect(foot({ status: "skipped" })).toBeNull();
    });
  });

  describe("its menu button", () => {
    const menuButton = (overrides: Partial<PlannerMeal>) =>
      /<button [^>]*aria-label="Meal options"[^>]*>/.exec(card(overrides)[2]!)?.[0];

    it.each([
      ["a Planned Meal dated today", {}],
      ["a Planned Meal dated after today", { date: "2026-10-30" }],
      ["an Untracked Meal that is still Planned", { untracked: true }],
    ])("shows on %s, closed", (_case, overrides) => {
      const button = menuButton(overrides)!;
      expect(button).toContain('aria-haspopup="menu"');
      expect(button).toContain('aria-expanded="false"');
    });

    it.each([
      ["a Confirmed Meal", { status: "confirmed" as const }],
      ["a Skipped Meal", { status: "skipped" as const }],
      ["an Unconfirmed Meal", { date: "2026-10-27" }],
      ["an Unconfirmed Untracked Meal", { date: "2026-10-27", untracked: true }],
    ])("isn't shown on %s", (_case, overrides) => {
      expect(menuButton(overrides)).toBeUndefined();
    });

    it("takes Edit and Remove off the card itself", () => {
      const buttons = [...card()[2]!.matchAll(/<button [^>]*>(.*?)<\/button>/g)].map((button) => markupText(button[1]!));
      expect(buttons).not.toContain("Edit");
      expect(buttons).not.toContain("Remove");
    });
  });

  describe("its Reopen button", () => {
    const reopen = (html: string) => /<button [^>]*class="meal-card-reopen"[^>]*>(.*?)<\/button>/.exec(html)?.[1];

    it.each([
      ["a Confirmed Meal", { status: "confirmed" as const }],
      ["a Confirmed · Untracked Meal", { status: "confirmed" as const, untracked: true }],
      ["a Skipped Meal", { status: "skipped" as const }],
      ["a Confirmed Meal on an earlier day", { status: "confirmed" as const, date: "2026-10-27" }],
    ])("shows on %s, in the card's head", (_case, overrides) => {
      const html = card(overrides)[2]!;
      expect(markupText(reopen(html)!)).toBe("Reopen");
      expect(html).toMatch(/<div class="meal-card-head">.*class="meal-card-reopen"/);
    });

    it.each([
      ["a Planned Meal", {}],
      ["an Untracked Meal that is still Planned", { untracked: true }],
      ["an Unconfirmed Meal", { date: "2026-10-27" }],
      ["an Unconfirmed Untracked Meal", { date: "2026-10-27", untracked: true }],
    ])("isn't shown on %s", (_case, overrides) => {
      expect(reopen(card(overrides)[2]!)).toBeUndefined();
    });
  });
});

describe("the Meal menu", () => {
  const renderMenu = () =>
    renderToStaticMarkup(
      createElement(MealMenuList, {
        meal: meal(),
        label: "Weekday Lunch",
        onEdit: () => {},
        onAddSlot: () => {},
        onDelete: () => {},
      }),
    );
  const items = (html: string) => [...html.matchAll(/<button ([^>]*role="menuitem"[^>]*)>(.*?)<\/button>/g)];

  it("shows the Meal's day, Meal Type and hour, and its name", () => {
    const html = renderMenu();
    expect(markupText(/<p class="meal-menu-eyebrow">(.*?)<\/p>/.exec(html)![1]!)).toBe("Thu 29 · Lunch · 12:30");
    expect(markupText(/<p class="meal-menu-name">(.*?)<\/p>/.exec(html)![1]!)).toBe("Weekday Lunch");
  });

  it("offers Edit Meal, Add slot and Delete this Meal, with Delete in red", () => {
    const found = items(renderMenu());
    expect(found.map((item) => markupText(item[2]!))).toEqual(["Edit Meal", "Add slot", "Delete this Meal"]);
    expect(found[2]![1]).toContain("meal-menu-delete");
    expect(found[0]![1]).not.toContain("meal-menu-delete");
  });

  it("is a menu", () => {
    expect(renderMenu()).toMatch(/^<div [^>]*role="menu"/);
  });
});
