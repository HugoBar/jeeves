import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PlannerMeal, PlannerMealSlot } from "./meal-card";
import { MealFormFields, NewMealSlotsCard } from "./meal-form";
import { markupText } from "@/app/ui-test-helpers";

// Thursday 29 Oct 2026: this week runs 26 Oct–1 Nov, next week 2–8 Nov.
const today = "2026-10-29";

// Each ▲ or ▼ on a Meal form's slots, in order, by its name.
const moveButtons = (html: string) =>
  [...html.matchAll(/<button type="button"[^>]*aria-label="(Move [^"]*)"[^>]*>/g)].map((m) => ({
    label: m[1],
    disabled: /\sdisabled=""/.test(m[0]),
  }));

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

describe("the Meal form", () => {
  const mealTypes = [
    { id: "dinner", label: "Dinner" },
    { id: "lunch", label: "Lunch" },
  ];
  type FormProps = ComponentProps<typeof MealFormFields>;
  const renderForm = (props: Partial<FormProps> = {}) =>
    renderToStaticMarkup(
      createElement(MealFormFields, {
        errors: [],
        values: { mealTypeId: "", hour: "", name: "", untracked: false, repeatOn: [] },
        repeat: { past: false, locked: false },
        mealTypes,
        ...props,
      }),
    );
  // What Edit Meal adds to the Meal it shows: no slot added on the form.
  const editing = (slots: PlannerMealSlot[] = []) => ({ ...meal({ slots }), added: new Set<string>(), onAddSlot: () => {}, onRemoveAdded: () => {} });
  const renderEditForm = (props: Partial<FormProps> = {}) =>
    renderForm({ mealTypes: [], editing: editing(), values: { hour: "12:30", name: "Weekday Lunch", untracked: false, repeatOn: [] }, ...props });
  const banner = (html: string) => markupText(/<div role="alert" class="banner banner-error">(.*?)<\/div>/.exec(html)?.[1] ?? "");
  const errorTexts = (html: string) => [...html.matchAll(/<p class="form-error">(.*?)<\/p>/g)].map((m) => markupText(m[1]!));
  const input = (html: string, name: string) => new RegExp(`<input [^>]*name="${name}"[^>]*>`).exec(html)?.[0] ?? "";

  it("offers the Meal Types as chips when adding, saying it can't be changed after", () => {
    const html = renderForm();
    const chips = [...html.matchAll(/<label class="chip meal-type-chip">(.*?)<\/label>/g)].map((m) => markupText(m[1]!));
    expect(chips).toEqual(["Dinner", "Lunch"]);
    expect(html).toMatch(/<input type="radio"[^>]*name="mealTypeId" value="dinner"/);
    expect(markupText(html)).toContain("It can't be changed after the Meal is added.");
  });

  it("shows the Meal Type locked when editing, saying it can't be changed", () => {
    const html = renderEditForm();
    expect(html).not.toContain('name="mealTypeId"');
    expect(markupText(/<span class="field-locked">(.*?)<\/span>/.exec(html)![1]!)).toBe("Lunch");
    expect(markupText(html)).toContain("A Meal's type can't be changed.");
  });

  it("takes the hour as typed 24-hour text, like 19:30", () => {
    const hour = input(renderEditForm(), "hour");
    expect(hour).not.toContain('type="time"');
    expect(hour).toContain('placeholder="19:30"');
    expect(hour).toContain('value="12:30"');
  });

  it("marks the name optional, and says what an empty one shows", () => {
    expect(markupText(renderForm())).toContain("Name · optional");
    expect(input(renderForm(), "name")).toContain('placeholder="Leave empty to show the Meal Type"');
    expect(input(renderForm({ values: { mealTypeId: "dinner", hour: "", name: "", untracked: false, repeatOn: [] } }), "name")).toContain(
      "placeholder=\"Leave empty to show &quot;Dinner&quot;\"",
    );
    expect(input(renderEditForm(), "name")).toContain("placeholder=\"Leave empty to show &quot;Lunch&quot;\"");
  });

  it("shows no banner before a submit is rejected", () => {
    expect(renderForm()).not.toContain('role="alert"');
  });

  it("counts the real errors in its banner, and shows each under its field", () => {
    const two = renderForm({ errors: ["invalidHour", "noMealType"] });
    expect(banner(two)).toBe("Fix 2 things to add this Meal. They're marked in red below.");
    expect(errorTexts(two)).toEqual(["Pick a Meal Type. It can't be changed later.", "Enter an hour, like 19:30."]);
    expect(input(two, "hour")).toContain('aria-invalid="true"');
    // The error takes the hint's place.
    expect(markupText(two)).not.toContain("It can't be changed after the Meal is added.");

    const one = renderEditForm({ errors: ["invalidHour"] });
    expect(banner(one)).toBe("Fix 1 thing to save this Meal. It's marked in red below.");
    expect(errorTexts(one)).toEqual(["Enter an hour, like 19:30."]);
  });

  describe("its Slots card when adding", () => {
    type CardProps = ComponentProps<typeof NewMealSlotsCard>;
    const slotPickers: CardProps["pickers"] = {
      slotCategories: [
        { id: "main", label: "Main Dish", kind: "role" },
        { id: "side", label: "Side Dish", kind: "role" },
      ],
      slotFoods: {
        recipes: [{ id: "curry", label: "Chicken curry", portions: 4, categoryIds: ["main"] }],
        products: [{ id: "rice", label: "Basmati rice", defaultUnit: "g", categoryIds: ["side"] }],
      },
    };
    const added = [
      { food: "recipe:curry", amount: "4", slotCategoryId: "main" },
      { food: "product:rice", amount: "150", slotCategoryId: "side" },
    ];
    const renderCard = (props: Partial<CardProps> = {}) =>
      renderToStaticMarkup(createElement(NewMealSlotsCard, { pickers: slotPickers, initial: added, onAddSlot: () => {}, ...props }));
    const slotRows = (html: string) => [...html.matchAll(/<li class="(slot-row[^"]*)"[^>]*>(.*?)<\/li>/g)];

    it("is the Slots card of a New Meal", () => {
      const html = renderForm({ slotsCard: createElement(NewMealSlotsCard, { pickers: slotPickers, onAddSlot: () => {} }) });
      expect(html).toMatch(/<h2>Slots<\/h2><p class="field-hint">Add slots now, or later from the Planner.<\/p>/);
    });

    it("says slots can be added now or later, and offers Add slot", () => {
      const html = renderCard({ initial: [] });
      expect(markupText(html)).toContain("Add slots now, or later from the Planner.");
      expect(markupText(html)).not.toContain("No slots yet");
      expect(html).toMatch(/<button type="button"[^>]*>.*?Add slot<\/button>/s);
    });

    it("shows each added slot's pill, Portions or quantity and food, with × to remove it", () => {
      const rows = slotRows(renderCard());
      expect(rows.map((row) => markupText(row[2]!))).toEqual(["Main Dish 4 portions Chicken curry", "Side Dish 150 g Basmati rice"]);
      expect(rows[0]![2]).toMatch(/<button type="button"[^>]*aria-label="Remove Main Dish slot"/);
    });

    it("offers ▲ and ▼ on each added slot, named for it, with the first's ▲ and the last's ▼ disabled", () => {
      expect(moveButtons(renderCard())).toEqual([
        { label: "Move Main Dish up", disabled: true },
        { label: "Move Main Dish down", disabled: false },
        { label: "Move Side Dish up", disabled: false },
        { label: "Move Side Dish down", disabled: true },
      ]);
    });

    it("shows a chevron on each added slot, as the Planner's slots have", () => {
      const rows = slotRows(renderCard());
      expect(rows.every((row) => row[2]!.includes("slot-row-chevron"))).toBe(true);
    });

    it("sends the added slots with the form, in the order shown", () => {
      const html = renderCard();
      const sent = (name: string) => [...html.matchAll(new RegExp(`<input type="hidden" name="${name}" value="([^"]*)"`, "g"))].map((m) => m[1]);
      expect(sent("slotFood")).toEqual(["recipe:curry", "product:rice"]);
      expect(sent("slotAmount")).toEqual(["4", "150"]);
      expect(sent("slotCategoryId")).toEqual(["main", "side"]);
    });

    it("says which slot was refused and why, under it", () => {
      const rows = slotRows(renderCard({ errors: [{ row: 2, code: "unavailableFood" }] }));
      expect(rows[0]![2]).not.toContain("form-error");
      expect(markupText(rows[1]![2]!)).toContain(
        "Slot 2 (Basmati rice): That was removed or no longer fits this slot. Pick another.",
      );
    });

    // Removed since, say, so its label is gone too.
    it("names a refused slot by its row alone when its food is no longer offered", () => {
      const html = renderCard({
        initial: [{ food: "product:gone", amount: "1", slotCategoryId: "side" }],
        errors: [{ row: 1, code: "unavailableFood" }],
      });
      expect(markupText(html)).toContain("Slot 1: That was removed or no longer fits this slot. Pick another.");
    });

    it("counts refused slots in the form's banner", () => {
      const html = renderForm({ slotErrors: [{ row: 2, code: "unavailableFood" }] });
      expect(banner(html)).toBe("Fix 1 thing to add this Meal. It's marked in red below.");
    });
  });

  it("lists the Meal's slots when editing, or says No slots yet", () => {
    expect(markupText(renderEditForm())).toContain("No slots yet");
    const slot: PlannerMealSlot = {
      id: "slot-1",
      slotCategoryId: "main",
      slotCategoryLabel: "Main Dish",
      slotCategoryArchived: false,
      food: { content: "recipe", id: "r1", label: "Chicken curry", portions: 4, archived: false },
      warnings: null,
    };
    const html = renderEditForm({ editing: editing([slot]) });
    expect(markupText(html)).not.toContain("No slots yet");
    expect(markupText(html)).toMatch(/Main Dish 4 portions Chicken curry/);
  });

  describe("its Tracking and repeat card", () => {
    const card = (html: string) => /<section class="card form-card ?">\s*<div><h2>Tracking and repeat<\/h2>.*?<\/section>/s.exec(html)?.[0] ?? "";
    const untracked = (html: string) => /<input [^>]*name="untracked"[^>]*>/.exec(html)?.[0] ?? "";

    it("has an Untracked switch saying what it means", () => {
      const html = card(renderForm());
      expect(markupText(html)).toContain("Untracked Eating out or food from outside. Nothing is deducted from Stock.");
    });

    // A real checkbox with its label around it, so a tap on the words flips it.
    it("is a checkbox with a label", () => {
      const html = card(renderForm());
      expect(untracked(html)).toMatch(/type="checkbox"/);
      const label = /<label [^>]*>(.*?)<\/label>/s.exec(html)?.[1] ?? "";
      expect(label).toContain('name="untracked"');
      expect(markupText(label)).toMatch(/^Untracked /);
    });

    it("starts off for a New Meal, and shows an edited Meal's setting", () => {
      expect(untracked(renderForm())).not.toContain("checked");
      expect(untracked(renderEditForm({ values: { hour: "12:30", name: "", untracked: true, repeatOn: [] } }))).toContain('checked=""');
    });

    describe("on a Meal of a Meal Series", () => {
      const repeatOn = (html: string) => /<fieldset class="form-field meal-form-repeat"[^>]*>.*?<\/fieldset>/s.exec(html)?.[0] ?? "";
      const values = { hour: "12:30", name: "Weekday Lunch", untracked: false, repeatOn: ["1", "2", "3", "4", "5"] };

      it("shows its days, which can be changed, saying how a change applies", () => {
        const html = repeatOn(renderEditForm({ values, repeat: { past: false, locked: false, seriesStartedOn: "2026-10-26" } }));
        expect(html).not.toMatch(/<fieldset[^>]*disabled/);
        expect([...html.matchAll(/<input [^>]*>/g)].filter((m) => m[0].includes('checked=""')).length).toBe(5);
        expect(markupText(html)).toContain(
          "Part of a series that started Mon 26 Oct. Changing the days applies from this Meal on, without asking; untick every day to end the series here. Other changes ask which Meals on Save.",
        );
      });

      it("shows them disabled, without that note, once the series ended", () => {
        const html = repeatOn(renderEditForm({ values, repeat: { past: false, locked: true } }));
        expect(html).toMatch(/<fieldset[^>]*disabled/);
        expect(markupText(html)).not.toContain("Part of a series");
      });
    });
  });
});
