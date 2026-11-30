import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EditMealPanelView } from "./edit-meal-panel";
import { NO_SLOT_EDITS, type SlotEdits } from "./edit-meal-slots";
import type { Pickers, PlannerMeal, PlannerMealSlot } from "./meal-card";
import { markupText } from "@/app/ui-test-helpers";

// Thursday 29 Oct 2026: this week runs 26 Oct–1 Nov, next week 2–8 Nov.
const today = "2026-10-29";

const pickers: Pickers = {
  mealTypes: [],
  templates: [],
  slotCategories: [],
  archivedSlotCategories: [],
  slotFoods: { recipes: [], products: [] },
};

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

describe("the Meal panel with a slot picked", () => {
  const main: PlannerMealSlot = {
    id: "slot-1",
    slotCategoryId: "main",
    slotCategoryLabel: "Main Dish",
    slotCategoryArchived: false,
    food: { content: "empty" },
    warnings: null,
  };
  const panelPickers = { ...pickers, slotCategories: [{ id: "main", label: "Main Dish", kind: "role" as const }] };
  const renderView = (picking: ComponentProps<typeof EditMealPanelView>["picking"]) =>
    renderToStaticMarkup(
      createElement(EditMealPanelView, {
        meal: meal({ date: "2026-11-03", slots: [main] }),
        week: "next",
        pickers: panelPickers,
        picking,
        onPicking: () => {},
        slotEdits: NO_SLOT_EDITS,
        onSlotEdits: () => {},
        addingSlot: null,
        onAddingSlot: () => {},
        onClose: () => {},
      }),
    );

  it("taps a slot on Edit Meal to pick for it", () => {
    const html = renderView(null);
    expect(html).toMatch(/<button type="button" class="slot-row-main"[^>]*>.*?Main Dish/);
  });

  it("offers ▲ and ▼ on each slot on Edit Meal, with the first's ▲ and the last's ▼ disabled", () => {
    const side = { ...main, id: "slot-2", slotCategoryId: "side", slotCategoryLabel: "Side Dish" };
    const html = renderToStaticMarkup(
      createElement(EditMealPanelView, {
        meal: meal({ slots: [main, side] }),
        week: "this",
        pickers: panelPickers,
        picking: null,
        onPicking: () => {},
        slotEdits: NO_SLOT_EDITS,
        onSlotEdits: () => {},
        addingSlot: null,
        onAddingSlot: () => {},
        onClose: () => {},
      }),
    );
    expect(moveButtons(html)).toEqual([
      { label: "Move Main Dish up", disabled: true },
      { label: "Move Main Dish down", disabled: false },
      { label: "Move Side Dish up", disabled: false },
      { label: "Move Side Dish down", disabled: true },
    ]);
  });

  it("disables both on a Meal's only slot", () => {
    expect(moveButtons(renderView(null)).map((button) => button.disabled)).toEqual([true, true]);
  });

  it("replaces the panel's content with the picker, headed Back to the Meal", () => {
    const html = renderView({ slotId: "slot-1", screen: { kind: "pick" } });
    expect(markupText(/<button [^>]*class="side-panel-back"[^>]*>(.*?)<\/button>/.exec(html)![1]!)).toBe("Back to Weekday Lunch");
    expect(html).not.toContain("side-panel-label");
    expect(markupText(/<p class="side-panel-eyebrow">(.*?)<\/p>/.exec(html)![1]!)).toBe("Weekday Lunch · Tue 3 Nov · 12:30");
    expect(markupText(/<h2 [^>]*>(.*?)<\/h2>/.exec(html)![1]!)).toBe("Pick for Main Dish");
    expect(html).toContain("slot-picker-scope");
  });

  it("stacks nothing on top, and keeps the unsaved form hidden behind", () => {
    const html = renderView({ slotId: "slot-1", screen: { kind: "category", fromPick: true } });
    expect(html).not.toContain("<dialog");
    expect(markupText(/<h2 [^>]*>(.*?)<\/h2>/.exec(html)![1]!)).toBe("Change Slot Category");
    expect(html).toMatch(/<div class="meal-panel-content" hidden="">.*<input [^>]*name="hour"/);
  });

  it("goes back to the Meal once the slot is gone", () => {
    const html = renderView({ slotId: "removed", screen: { kind: "pick" } });
    expect(markupText(/<h2 [^>]*>(.*?)<\/h2>/.exec(html)![1]!)).toBe("Edit Weekday Lunch");
    expect(html).not.toMatch(/meal-panel-content" hidden/);
  });
});

describe("Edit Meal's slot changes, kept until Save", () => {
  const slot = (id: string, slotCategoryId: string, slotCategoryLabel: string): PlannerMealSlot => ({
    id,
    slotCategoryId,
    slotCategoryLabel,
    slotCategoryArchived: false,
    food: { content: "empty" },
    warnings: null,
  });
  const slots = [slot("slot-1", "main", "Main Dish"), slot("slot-2", "veg", "Vegetables"), slot("slot-3", "fruit", "Fruit")];
  const editPickers = {
    ...pickers,
    slotFoods: { recipes: [], products: [{ id: "broth", label: "Broth", defaultUnit: "ml" as const, categoryIds: ["veg"] }] },
    slotCategories: [
      { id: "main", label: "Main Dish", kind: "role" as const },
      { id: "veg", label: "Vegetables", kind: "kind" as const },
      { id: "fruit", label: "Fruit", kind: "kind" as const },
      { id: "fish", label: "Fish", kind: "kind" as const },
    ],
  };
  const renderEdit = (
    slotEdits: SlotEdits,
    picking: ComponentProps<typeof EditMealPanelView>["picking"] = null,
    addingSlot: ComponentProps<typeof EditMealPanelView>["addingSlot"] = null,
  ) =>
    renderToStaticMarkup(
      createElement(EditMealPanelView, {
        meal: meal({ slots }),
        week: "this",
        pickers: editPickers,
        picking,
        onPicking: () => {},
        slotEdits,
        onSlotEdits: () => {},
        addingSlot,
        onAddingSlot: () => {},
        onClose: () => {},
      }),
    );
  const shown = (html: string) =>
    [...html.matchAll(/<li class="slot-row[^"]*">.*?<\/li>/g)].map((row) => markupText(row[0]).split(" ")[0]);
  const hidden = (html: string, name: string) =>
    [...html.matchAll(new RegExp(`<input type="hidden" name="${name}" value="([^"]*)"`, "g"))].map((m) => m[1]);

  it("sends no slot changes while there are none", () => {
    const html = renderEdit(NO_SLOT_EDITS);
    expect(shown(html)).toEqual(["Main", "Vegetables", "Fruit"]);
    expect(hidden(html, "slotOrder")).toEqual([]);
    expect(hidden(html, "removedSlotId")).toEqual([]);
  });

  it("shows a removed slot gone, and sends it removed with the rest kept", () => {
    const html = renderEdit({ ...NO_SLOT_EDITS, removed: ["slot-2"] });
    expect(shown(html)).toEqual(["Main", "Fruit"]);
    expect(hidden(html, "slotOrder")).toEqual(["slot-1", "slot-3"]);
    expect(hidden(html, "changedSlotId")).toEqual([]);
    expect(hidden(html, "removedSlotId")).toEqual(["slot-2"]);
  });

  it("shows the slots in their new order, and sends them in it", () => {
    const html = renderEdit({ ...NO_SLOT_EDITS, order: ["slot-3", "slot-1", "slot-2"] });
    expect(shown(html)).toEqual(["Fruit", "Main", "Vegetables"]);
    expect(hidden(html, "slotOrder")).toEqual(["slot-3", "slot-1", "slot-2"]);
  });

  it("shows a slot added meanwhile after the ones put in order", () => {
    const html = renderEdit({ ...NO_SLOT_EDITS, order: ["slot-2", "slot-1"] });
    expect(shown(html)).toEqual(["Vegetables", "Main", "Fruit"]);
  });

  it("shows a slot's new Slot Category, and sends it", () => {
    const html = renderEdit({ ...NO_SLOT_EDITS, slotCategories: { "slot-1": "fish" } });
    expect(shown(html)).toEqual(["Fish", "Vegetables", "Fruit"]);
    expect(hidden(html, "changedSlotId")).toEqual(["slot-1"]);
    expect(hidden(html, "changedSlotCategoryId")).toEqual(["fish"]);
  });

  it("picks food for the new Slot Category, checked against it", () => {
    const html = renderEdit({ ...NO_SLOT_EDITS, slotCategories: { "slot-1": "fish" } }, { slotId: "slot-1", screen: { kind: "pick" } });
    expect(markupText(/<h2 [^>]*>(.*?)<\/h2>/.exec(html)![1]!)).toBe("Pick for Fish");
    expect(hidden(html, "slotCategoryId")).toEqual(["fish"]);
  });

  it("goes back to the Meal when the slot picked for was removed on the form", () => {
    const html = renderEdit({ ...NO_SLOT_EDITS, removed: ["slot-1"] }, { slotId: "slot-1", screen: { kind: "pick" } });
    expect(markupText(/<h2 [^>]*>(.*?)<\/h2>/.exec(html)![1]!)).toBe("Edit Weekday Lunch");
  });

  // 300 ml of Broth in a new Vegetables slot.
  const broth = { key: "new-1", input: { food: "product:broth", amount: "300", slotCategoryId: "veg" } };

  it("offers Add slot under the slots", () => {
    expect(markupText(/<button type="button" class="meal-form-add-slot">(.*?)<\/button>/.exec(renderEdit(NO_SLOT_EDITS))![1]!)).toBe("Add slot");
  });

  it("shows a slot added on the form after the others, with its food, and sends it", () => {
    const html = renderEdit({ ...NO_SLOT_EDITS, added: [broth] });
    expect(shown(html)).toEqual(["Main", "Vegetables", "Fruit", "Vegetables"]);
    expect(markupText([...html.matchAll(/<li class="slot-row[^"]*">.*?<\/li>/g)][3]![0])).toMatch(/Broth/);
    expect(hidden(html, "slotOrder")).toEqual(["slot-1", "slot-2", "slot-3", "new-1"]);
    expect(hidden(html, "addedSlotKey")).toEqual(["new-1"]);
    expect(hidden(html, "addedSlotFood")).toEqual(["product:broth"]);
    expect(hidden(html, "addedSlotAmount")).toEqual(["300"]);
    expect(hidden(html, "addedSlotCategoryId")).toEqual(["veg"]);
  });

  it("moves a slot added on the form like the others, and removes it with ×", () => {
    const html = renderEdit({ ...NO_SLOT_EDITS, added: [broth], order: ["new-1", "slot-1", "slot-2", "slot-3"] });
    expect(shown(html)).toEqual(["Vegetables", "Main", "Vegetables", "Fruit"]);
    expect(hidden(html, "slotOrder")).toEqual(["new-1", "slot-1", "slot-2", "slot-3"]);
    expect([...html.matchAll(/aria-label="(Remove [^"]*)"/g)].map((m) => m[1])).toEqual(["Remove Vegetables slot"]);
    // Its food is picked again by adding it again: it isn't in the Meal yet.
    expect(html.match(/<button type="button" class="slot-row-main"/g)).toHaveLength(3);
  });

  it("replaces the panel's content with Add a slot, headed Back to the Meal, keeping the form hidden behind", () => {
    const html = renderEdit(NO_SLOT_EDITS, null, { kind: "food" });
    expect(markupText(/<button [^>]*class="side-panel-back"[^>]*>(.*?)<\/button>/.exec(html)![1]!)).toBe("Back to Weekday Lunch");
    expect(markupText(/<h2 [^>]*>(.*?)<\/h2>/.exec(html)![1]!)).toBe("Add a slot");
    expect(html).toMatch(/<div class="meal-panel-content" hidden="">.*<input [^>]*name="hour"/);
  });
});
