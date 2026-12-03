// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { NewMealSlotsCard } from "./meal-form";
import { mountRoot } from "@/app/_helpers/ui-test-helpers";

const page = mountRoot();

type CardProps = ComponentProps<typeof NewMealSlotsCard>;

const pickers: CardProps["pickers"] = {
  slotCategories: [
    { id: "main", label: "Main Dish", kind: "role" },
    { id: "side", label: "Side Dish", kind: "role" },
    { id: "dessert", label: "Dessert", kind: "role" },
  ],
  slotFoods: {
    recipes: [{ id: "curry", label: "Chicken curry", portions: 4, categoryIds: ["main"] }],
    products: [{ id: "rice", label: "Basmati rice", defaultUnit: "g", categoryIds: ["side"] }],
  },
};

const added = [
  { food: "recipe:curry", amount: "4", slotCategoryId: "main" },
  { food: "product:rice", amount: "150", slotCategoryId: "side" },
  { food: "", amount: "", slotCategoryId: "dessert" },
];

beforeEach(() => {
  // In a form, as on New Meal, so what it sends can be read back.
  act(() =>
    page.root.render(
      createElement("form", null, createElement(NewMealSlotsCard, { pickers, initial: added, onAddSlot: () => {} })),
    ),
  );
});

const button = (label: string) => page.container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const press = (label: string) => act(() => button(label).click());
const sent = (name: string) => new FormData(page.container.querySelector("form")!).getAll(name);

describe("moving a slot on New Meal", () => {
  it("sends the slots in their new order, each keeping its food and amount", () => {
    press("Move Main Dish down");

    expect(sent("slotCategoryId")).toEqual(["side", "main", "dessert"]);
    expect(sent("slotFood")).toEqual(["product:rice", "recipe:curry", ""]);
    expect(sent("slotAmount")).toEqual(["150", "4", ""]);
  });

  it("disables ▲ on the slot that is now first, and ▼ on the one now last", () => {
    press("Move Dessert up");
    press("Move Dessert up");

    expect(button("Move Dessert up").disabled).toBe(true);
    expect(button("Move Side Dish down").disabled).toBe(true);
    expect(button("Move Main Dish up").disabled).toBe(false);
  });

  it("keeps the focus on the moved slot, on its other button once it can't move further", () => {
    button("Move Main Dish down").focus();
    press("Move Main Dish down");
    expect(document.activeElement).toBe(button("Move Main Dish down"));

    press("Move Main Dish down");
    expect(document.activeElement).toBe(button("Move Main Dish up"));
  });
});
