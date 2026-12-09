import { beforeAll, describe, expect, it } from "vitest";
import { listActiveCategories } from "./food-categories";
import { listActiveMealTypes } from "./meal-types";
import { addMealSlot, createMeal, fillMealSlot, getMeal } from "./meals";
import { createProduct, removeProduct } from "./products";
import { loadStockProjection } from "./projected-stock";
import { createRecipe, removeRecipe } from "./recipes";
import { restockProduct } from "./stock-movements";
import { createTestDb, type TestDb } from "./test-database";

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});

async function aProduct(name: string, fields: { defaultUnit: "g" | "ml" | "pc"; density: number | null }) {
  const result = await createProduct(db, { name, ...fields, packSize: null, categoryIds: [] });
  if (!result.ok) throw new Error(`Could not create ${name}: ${result.error}`);
  return result.product;
}

describe("loadStockProjection", () => {
  it("loads every tracked Meal not yet eaten up to the given day, with what its slots need", async () => {
    const lunch = (await listActiveMealTypes(db)).find((mealType) => mealType.seedKey === "lunch")!;
    const slotCategoryId = (await listActiveCategories(db))[0]!.id;
    const rice = await aProduct("Rice", { defaultUnit: "g", density: null });
    const milk = await aProduct("Milk", { defaultUnit: "ml", density: 1.03 });
    await restockProduct(db, rice.id, 500);
    const recipe = await createRecipe(db, {
      name: "Rice Pudding",
      portions: 4,
      steps: "Simmer",
      prepTimeMinutes: 40,
      sourceUrl: null,
      ingredients: [
        { productId: rice.id, amount: 200, unit: "g", minor: false },
        { productId: milk.id, amount: 1, unit: "cup", minor: true },
      ],
      categoryOverrides: [],
    });
    const meal = (date: string) => createMeal(db, { date, hour: "12:30", name: null, mealTypeId: lunch.id });

    // Its day has passed: Unconfirmed, still to be eaten as far as Stock knows.
    const unconfirmed = await meal("2026-10-01");
    await addMealSlot(db, unconfirmed.id, {
      slotCategoryId,
      fill: { content: "product", productId: rice.id, quantity: 150 },
    });
    const planned = await meal("2026-11-10");
    await addMealSlot(db, planned.id, {
      slotCategoryId,
      fill: { content: "recipe", recipeId: recipe.id, portions: 2 },
    });
    const eatenOut = await createMeal(db, { date: "2026-11-10", hour: "12:30", name: null, mealTypeId: lunch.id, untracked: true });
    const afterRange = await meal("2026-12-01");
    // Both are used by slots, so removing them Archives them: still projected.
    await removeRecipe(db, recipe.id);
    await removeProduct(db, rice.id);

    const { meals, products } = await loadStockProjection(db, "2000-01-01", "2026-11-30");

    const [unconfirmedSlot] = (await getMeal(db, unconfirmed.id))!.slots;
    const [plannedSlot] = (await getMeal(db, planned.id))!.slots;
    expect(meals.toSorted((a, b) => a.date.localeCompare(b.date))).toEqual([
      {
        id: unconfirmed.id,
        date: "2026-10-01",
        hour: "12:30",
        createdAt: expect.any(Date),
        priority: lunch.priority,
        status: "planned",
        untracked: false,
        slots: [{ id: unconfirmedSlot!.id, content: "product", productId: rice.id, quantity: 150 }],
      },
      {
        id: planned.id,
        date: "2026-11-10",
        hour: "12:30",
        createdAt: expect.any(Date),
        priority: lunch.priority,
        status: "planned",
        untracked: false,
        slots: [
          {
            id: plannedSlot!.id,
            content: "recipe",
            portions: 2,
            recipe: {
              portions: 4,
              ingredients: [
                { productId: rice.id, amount: 200, unit: "g" },
                { productId: milk.id, amount: 1, unit: "cup" },
              ],
            },
          },
        ],
      },
    ]);
    expect(meals.map((m) => m.id)).not.toContain(eatenOut.id);
    expect(meals.map((m) => m.id)).not.toContain(afterRange.id);
    expect(products).toEqual(
      new Map([
        [rice.id, { name: "Rice", defaultUnit: "g", density: null, stock: 500 }],
        [milk.id, { name: "Milk", defaultUnit: "ml", density: 1.03, stock: 0 }],
      ]),
    );
  });

  it("leaves out a Planned Meal before the first day still asked about, which stays as it was", async () => {
    const lunch = (await listActiveMealTypes(db)).find((mealType) => mealType.seedKey === "lunch")!;
    const meal = (date: string) => createMeal(db, { date, hour: "12:30", name: null, mealTypeId: lunch.id });
    // The first day asked about is Monday 2 Nov 2026.
    const tooOld = await meal("2026-11-01");
    const asked = await meal("2026-11-02");

    const { meals } = await loadStockProjection(db, "2026-11-02", "2026-11-30");

    const ids = meals.map((m) => m.id);
    expect(ids).toContain(asked.id);
    expect(ids).not.toContain(tooOld.id);
    expect((await getMeal(db, tooOld.id))!.status).toBe("planned");
  });

  it("loads empty and Leftovers slots, in their order", async () => {
    const dinner = (await listActiveMealTypes(db)).find((mealType) => mealType.seedKey === "dinner")!;
    const slotCategoryId = (await listActiveCategories(db))[0]!.id;
    const empty = { slotCategoryId, fill: { content: "empty" as const } };
    const meal = await createMeal(
      db,
      { date: "2026-11-20", hour: "20:00", name: "Two Slots", mealTypeId: dinner.id },
      [empty, empty],
    );
    const [first, second] = (await getMeal(db, meal.id))!.slots;
    await fillMealSlot(db, first!.id, { content: "leftovers" });

    const { meals } = await loadStockProjection(db, "2000-01-01", "2026-11-30");

    expect(meals.find((m) => m.id === meal.id)!.slots).toEqual([
      { id: first!.id, content: "leftovers" },
      { id: second!.id, content: "empty" },
    ]);
  });
});
