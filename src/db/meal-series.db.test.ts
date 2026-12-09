import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { CategorySeedKey } from "@/core/food-categories";
import type { MealTypeSeedKey } from "@/core/meal-types";
import { isRepeatId, parseRepeatId, repeatId, repeatSlotId } from "@/core/meal-series";
import { createCategory, listActiveCategories, removeCategory } from "./food-categories";
import { getMealSeriesRule } from "./meal-series";
import { createMealType, listActiveMealTypes, removeMealType } from "./meal-types";
import { confirmMeal, listConfirmTakes, skipMeal } from "./confirmation";
import {
  addMealSlot,
  createMeal,
  deleteMeal,
  fillMealSlot,
  getMeal,
  getMealSlotContext,
  listMeals,
  listPlannedMealsBefore,
  removeMealSlot,
  setMealSlotCategory,
  updateMeal,
  type Meal,
} from "./meals";
import { createProduct } from "./products";
import { loadStockProjection } from "./projected-stock";
import { generateShoppingList, listUncertainCandidates } from "./shopping-list";
import { meals } from "./schema";
import { fillEmptyMealSlots, loadSuggestionContext } from "./suggestions";
import { createTestDb, type TestDb } from "./test-database";

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});

// 2026-11-12 is a Thursday; the planner then runs to Sunday 22 November.
const TODAY = "2026-11-12";

async function seededMealTypeId(seedKey: MealTypeSeedKey): Promise<string> {
  const mealType = (await listActiveMealTypes(db)).find((m) => m.seedKey === seedKey);
  if (!mealType) throw new Error(`No seeded ${seedKey}`);
  return mealType.id;
}

async function seededCategoryId(seedKey: CategorySeedKey): Promise<string> {
  const category = (await listActiveCategories(db)).find((c) => c.seedKey === seedKey);
  if (!category) throw new Error(`No seeded ${seedKey}`);
  return category.id;
}

// The Meal Series the Meal, or calculated repeat, belongs to.
async function seriesOf(mealId: string): Promise<string> {
  const repeat = parseRepeatId(mealId);
  if (repeat) return repeat.seriesId;
  const [meal] = await db.select({ seriesId: meals.seriesId }).from(meals).where(eq(meals.id, mealId));
  if (!meal?.seriesId) throw new Error("Not in a series");
  return meal.seriesId;
}

// The Meals named `name` from TODAY's Monday to `to`, by date: stored Meals
// and calculated repeats.
async function shownNamed(name: string, to = "2026-11-22"): Promise<Meal[]> {
  return (await listMeals(db, "2026-11-09", to))
    .filter((meal) => meal.name === name)
    .sort((a, b) => a.date.localeCompare(b.date));
}

// The stored Meals named `name` from TODAY's Monday to `to`, by date:
// calculated repeats left out.
async function mealsNamed(name: string, to = "2026-11-22"): Promise<Meal[]> {
  return (await shownNamed(name, to)).filter((meal) => !isRepeatId(meal.id));
}

describe("a Meal Series started on New Meal", () => {
  it("repeats copying its name, Meal Type, hour, Untracked and empty slots", async () => {
    const [grains, mainDish] = await Promise.all([seededCategoryId("grains"), seededCategoryId("main_dish")]);
    const productResult = await createProduct(db, {
      name: "Series Bread",
      defaultUnit: "g",
      density: null,
      packSize: null,
      categoryIds: [grains],
    });
    if (!productResult.ok) throw new Error(productResult.error);
    const dinnerId = await seededMealTypeId("dinner");

    await createMeal(
      db,
      { date: TODAY, hour: "19:30", name: "Weeknight", mealTypeId: dinnerId, untracked: true },
      [
        { slotCategoryId: mainDish, fill: { content: "empty" } },
        { slotCategoryId: grains, fill: { content: "product", productId: productResult.product.id, quantity: 80 } },
      ],
      [1, 3, 5],
    );

    const meals = await shownNamed("Weeknight");
    expect(meals.map((meal) => meal.date)).toEqual(["2026-11-12", "2026-11-13", "2026-11-16", "2026-11-18", "2026-11-20"]);
    for (const repeat of meals.slice(1)) {
      expect(repeat).toMatchObject({ hour: "19:30", mealTypeId: dinnerId, untracked: true, status: "planned" });
      expect(repeat.slots.map((slot) => [slot.slotCategoryId, slot.content])).toEqual([
        [mainDish, "empty"],
        [grains, "empty"],
      ]);
    }
    // The starting Meal keeps its food, and every Meal shows the series' days.
    expect(meals[0]!.slots[1]!.content).toBe("product");
    expect(meals.map((meal) => meal.repeats)).toEqual(meals.map(() => [1, 3, 5]));
  });
});

describe("calculated repeats", () => {
  it("are read without writing a row, and one deleted on its own never comes back", async () => {
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(db, { date: TODAY, hour: "12:00", name: "Mondays", mealTypeId: lunchId }, [], [1]);

    const [, repeat, ...more] = await shownNamed("Mondays");
    expect([repeat!.date, more]).toEqual(["2026-11-16", []]);
    expect((await mealsNamed("Mondays", "2026-12-06")).map((meal) => meal.date)).toEqual([TODAY]);
    await deleteMeal(db, repeat!.id);

    expect((await shownNamed("Mondays", "2026-12-06")).map((meal) => meal.date)).toEqual([
      "2026-11-12",
      "2026-11-23",
      "2026-11-30",
    ]);
    expect((await mealsNamed("Mondays", "2026-12-06")).map((meal) => meal.date)).toEqual([TODAY]);
  });

  it("stay in place for the real weeks after actions sent with a viewer date a year ahead", async () => {
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(db, { date: TODAY, hour: "12:00", name: "Clock Ahead", mealTypeId: lunchId }, [], [1, 3]);
    const seriesId = await seriesOf((await mealsNamed("Clock Ahead"))[0]!.id);
    const before = (await shownNamed("Clock Ahead", "2026-12-06")).map((meal) => [meal.date, meal.id]);

    // Monday 15 November 2027, a year on.
    expect(await skipMeal(db, repeatId(seriesId, "2027-11-15"), "2027-11-16")).toBe(true);
    expect(await confirmMeal(db, repeatId(seriesId, "2027-11-17"), { untracked: true, today: "2027-11-17" })).toEqual({ ok: true });
    await generateShoppingList(db, "2027-11-08", "2027-11-15", "2027-11-21");

    expect((await shownNamed("Clock Ahead", "2026-12-06")).map((meal) => [meal.date, meal.id])).toEqual(before);
    expect(before.map(([date]) => date)).toEqual([
      TODAY,
      "2026-11-16",
      "2026-11-18",
      "2026-11-23",
      "2026-11-25",
      "2026-11-30",
      "2026-12-02",
    ]);
  });

  it("repeat on a day that already has a Meal of the same Meal Type", async () => {
    const snack = await createMealType(db, { name: "Series Snack", priority: 4, allowsLeftovers: false });
    await createMeal(db, { date: "2026-11-17", hour: "10:00", name: "Other Snack", mealTypeId: snack.id });
    await createMeal(db, { date: TODAY, hour: "16:00", name: "Tuesday Snack", mealTypeId: snack.id }, [], [2]);

    expect((await shownNamed("Tuesday Snack")).map((meal) => meal.date)).toEqual(["2026-11-12", "2026-11-17"]);
  });

  it("are none for a series whose Meal Type is Archived", async () => {
    const brunch = await createMealType(db, { name: "Series Brunch", priority: 2, allowsLeftovers: false });
    await createMeal(db, { date: TODAY, hour: "11:00", name: "Brunch Days", mealTypeId: brunch.id }, [], [6, 7]);
    expect(await removeMealType(db, brunch.id)).toBe("archived");

    expect((await shownNamed("Brunch Days")).map((meal) => meal.date)).toEqual(["2026-11-12"]);
  });

  it("copy an Archived Slot Category", async () => {
    const category = await createCategory(db, { name: "Series Soon Gone", kind: "role" });
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(
      db,
      { date: TODAY, hour: "13:00", name: "Archived Slot", mealTypeId: lunchId },
      [{ slotCategoryId: category.id, fill: { content: "empty" } }],
      [5],
    );
    expect(await removeCategory(db, category.id)).toBe("archived");

    const [, repeat] = await shownNamed("Archived Slot");
    expect(repeat!.slots.map((slot) => [slot.slotCategoryId, slot.slotCategory.archived])).toEqual([[category.id, true]]);
  });
});

describe("a Meal Series started on Edit Meal", () => {
  it("copies the Meal as saved, with its slot changes", async () => {
    const [grains, mainDish] = await Promise.all([seededCategoryId("grains"), seededCategoryId("main_dish")]);
    const meal = await createMeal(
      db,
      { date: "2026-11-14", hour: "08:00", name: null, mealTypeId: await seededMealTypeId("breakfast") },
      [
        { slotCategoryId: grains, fill: { content: "empty" } },
        { slotCategoryId: mainDish, fill: { content: "empty" } },
      ],
    );
    const [first, second] = (await getMeal(db, meal.id))!.slots;

    await updateMeal(
      db,
      meal.id,
      { hour: "08:30", name: "Weekend Breakfast", untracked: false },
      { removed: [first!.id], order: [second!.id], slotCategories: [], added: [] },
      { repeatOn: [6, 7] },
    );

    const meals = await shownNamed("Weekend Breakfast");
    expect(meals.map((m) => [m.date, m.hour, m.repeats])).toEqual([
      ["2026-11-14", "08:30", [6, 7]],
      ["2026-11-15", "08:30", [6, 7]],
      ["2026-11-21", "08:30", [6, 7]],
      ["2026-11-22", "08:30", [6, 7]],
    ]);
    expect(meals[1]!.slots.map((slot) => slot.slotCategoryId)).toEqual([mainDish]);
  });
});

describe("deleting a Meal of a Meal Series", () => {
  it("\"this and all following\" deletes it and every later Planned repeat, and ends the series", async () => {
    const lunchId = await seededMealTypeId("lunch");
    // Started on Monday the 9th, so its repeats run from the 10th to the 22nd.
    await createMeal(db, { date: "2026-11-09", hour: "12:00", name: "Daily Ending", mealTypeId: lunchId }, [], [1, 2, 3, 4, 5, 6, 7]);
    const byDate = new Map((await shownNamed("Daily Ending")).map((meal) => [meal.date, meal]));
    expect(await skipMeal(db, byDate.get("2026-11-10")!.id, TODAY)).toBe(true);
    expect(await confirmMeal(db, byDate.get("2026-11-12")!.id, { untracked: true, today: TODAY })).toEqual({ ok: true });

    await deleteMeal(db, byDate.get("2026-11-11")!.id, "following");

    const left = await shownNamed("Daily Ending");
    expect(left.map((meal) => [meal.date, meal.status, meal.repeats])).toEqual([
      ["2026-11-09", "planned", [1, 2, 3, 4, 5, 6, 7]],
      ["2026-11-10", "skipped", [1, 2, 3, 4, 5, 6, 7]],
      ["2026-11-12", "confirmed", [1, 2, 3, 4, 5, 6, 7]],
    ]);
    // Ended: no later calculated repeats.
    expect((await shownNamed("Daily Ending", "2026-12-06")).map((meal) => meal.date)).toEqual(["2026-11-09", "2026-11-10", "2026-11-12"]);
  });

  it("keeps a series whose last Meal is deleted with \"only this one\" while it still repeats", async () => {
    const dinnerId = await seededMealTypeId("dinner");
    // Sunday the 22nd only: the planner shows no other Sunday after it.
    const meal = await createMeal(db, { date: "2026-11-22", hour: "19:00", name: "Lone Sunday", mealTypeId: dinnerId }, [], [7]);
    expect((await shownNamed("Lone Sunday")).map((m) => m.date)).toEqual(["2026-11-22"]);

    await deleteMeal(db, meal.id, "this");

    expect((await shownNamed("Lone Sunday", "2026-12-06")).map((m) => m.date)).toEqual(["2026-11-29", "2026-12-06"]);
  });

  it("removes an ended series once no Meal belongs to it", async () => {
    const lunchId = await seededMealTypeId("lunch");
    const meal = await createMeal(db, { date: TODAY, hour: "12:00", name: "All Gone", mealTypeId: lunchId }, [], [4]);
    const seriesId = await seriesOf(meal.id);

    await deleteMeal(db, meal.id, "following");

    expect(await shownNamed("All Gone")).toEqual([]);
    expect(await getMealSeriesRule(db, seriesId)).toBeUndefined();
  });

  it("\"only this one\" leaves the rest of the series repeating", async () => {
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(db, { date: TODAY, hour: "12:00", name: "Gap Thursday", mealTypeId: lunchId }, [], [4]);
    const [, repeat] = await shownNamed("Gap Thursday");

    await deleteMeal(db, repeat!.id, "this");

    expect((await shownNamed("Gap Thursday", "2026-12-06")).map((m) => m.date)).toEqual(["2026-11-12", "2026-11-26", "2026-12-03"]);
  });
});

describe("changing a Meal of a Meal Series", () => {
  it("\"this and all following\" rewrites it and every later Planned repeat to match the series, even ones edited on their own", async () => {
    const lunchId = await seededMealTypeId("lunch");
    // Started on Monday the 9th, so its repeats run from the 10th to the 22nd.
    await createMeal(db, { date: "2026-11-09", hour: "12:00", name: "Daily Change", mealTypeId: lunchId }, [], [1, 2, 3, 4, 5, 6, 7]);
    const byDate = new Map((await shownNamed("Daily Change")).map((meal) => [meal.date, meal.id]));
    expect(await skipMeal(db, byDate.get("2026-11-10")!, TODAY)).toBe(true);
    expect(await confirmMeal(db, byDate.get("2026-11-12")!, { untracked: true, today: TODAY })).toEqual({ ok: true });
    await updateMeal(db, byDate.get("2026-11-14")!, { hour: "14:00", name: "Saturday Change", untracked: false });

    expect(
      await updateMeal(db, byDate.get("2026-11-11")!, { hour: "13:00", name: "Late Change", untracked: true }, undefined, { scope: "following" }),
    ).toBe(true);

    const shown = async (date: string) => {
      const meal = (await getMeal(db, byDate.get(date)!))!;
      return [meal.hour, meal.name, meal.untracked, meal.status];
    };
    expect(await shown("2026-11-09")).toEqual(["12:00", "Daily Change", false, "planned"]);
    expect(await shown("2026-11-10")).toEqual(["12:00", "Daily Change", false, "skipped"]);
    expect(await shown("2026-11-11")).toEqual(["13:00", "Late Change", true, "planned"]);
    expect(await shown("2026-11-12")).toEqual(["12:00", "Daily Change", true, "confirmed"]);
    expect(await shown("2026-11-14")).toEqual(["13:00", "Late Change", true, "planned"]);
    expect(await shown("2026-11-22")).toEqual(["13:00", "Late Change", true, "planned"]);
    // Later calculated repeats copy the series as changed.
    const next = (await listMeals(db, "2026-11-23", "2026-11-29")).filter((meal) => meal.name === "Late Change");
    expect(next.map((meal) => [meal.hour, meal.untracked])).toEqual(Array(7).fill(["13:00", true]));
  });

  it("\"only this one\" changes only that Meal, and later repeats keep the series as it was", async () => {
    const dinnerId = await seededMealTypeId("dinner");
    await createMeal(db, { date: TODAY, hour: "19:00", name: "Thursday Dinner", mealTypeId: dinnerId }, [], [4]);
    const [first, second] = await shownNamed("Thursday Dinner");

    await updateMeal(db, first!.id, { hour: "20:00", name: "Late Thursday", untracked: false }, undefined, { scope: "this" });

    expect((await shownNamed("Late Thursday", "2026-12-06")).map((m) => m.date)).toEqual([TODAY]);
    expect((await shownNamed("Thursday Dinner", "2026-12-06")).map((m) => [m.date, m.hour])).toEqual([
      [second!.date, "19:00"],
      ["2026-11-26", "19:00"],
      ["2026-12-03", "19:00"],
    ]);
  });
});

describe("changing the slots of a Meal of a Meal Series", () => {
  const KEYS = ["main_dish", "salad", "grains", "soup", "fruit"] as const;

  async function seriesCategories() {
    const ids = await Promise.all(KEYS.map(seededCategoryId));
    return {
      ids: Object.fromEntries(KEYS.map((key, index) => [key, ids[index]!])) as Record<(typeof KEYS)[number], string>,
      names: new Map(ids.map((id, index) => [id, KEYS[index]!])),
    };
  }

  // What a Meal's slots show: each Slot Category's seed key and what it holds.
  async function slotsOf(id: string, names: Map<string, string>) {
    const meal = (await getMeal(db, id))!;
    return meal.slots.map((slot) => [
      names.get(slot.slotCategoryId),
      slot.content === "product" ? slot.product.name : slot.content,
    ]);
  }

  async function seriesProduct(name: string, categoryId: string): Promise<string> {
    const result = await createProduct(db, { name, defaultUnit: "g", density: null, packSize: null, categoryIds: [categoryId] });
    if (!result.ok) throw new Error(result.error);
    return result.product.id;
  }

  const UNCHANGED = { hour: "12:00", name: "Slot Lunch", untracked: false };

  it("\"this and all following\" gives the series this Meal's slots and rewrites every later Planned repeat, keeping food by series slot", async () => {
    const lunchId = await seededMealTypeId("lunch");
    const { ids, names } = await seriesCategories();
    const stew = await seriesProduct("Slot Stew", ids.main_dish);
    const greens = await seriesProduct("Slot Greens", ids.salad);
    const apple = await seriesProduct("Slot Apple", ids.fruit);
    // Started on Monday the 9th, so its repeats run from the 10th to the 22nd.
    await createMeal(
      db,
      { ...UNCHANGED, date: "2026-11-09", mealTypeId: lunchId },
      [ids.main_dish, ids.salad, ids.grains].map((slotCategoryId) => ({ slotCategoryId, fill: { content: "empty" } as const })),
      [1, 2, 3, 4, 5, 6, 7],
    );
    const byDate = new Map((await shownNamed("Slot Lunch")).map((meal) => [meal.date, meal]));
    const id = (date: string) => byDate.get(date)!.id;
    const slotIds = (date: string) => byDate.get(date)!.slots.map((slot) => slot.id);
    await fillMealSlot(db, slotIds("2026-11-11")[0]!, { content: "product", productId: stew, quantity: 200 });
    expect(await skipMeal(db, id("2026-11-10"), TODAY)).toBe(true);
    expect(await confirmMeal(db, id("2026-11-12"), { untracked: true, today: TODAY })).toEqual({ ok: true });
    // The 14th: food in its main dish and salad, and a slot of its own.
    await fillMealSlot(db, slotIds("2026-11-14")[0]!, { content: "product", productId: stew, quantity: 200 });
    await fillMealSlot(db, slotIds("2026-11-14")[1]!, { content: "product", productId: greens, quantity: 50 });
    await addMealSlot(db, id("2026-11-14"), { slotCategoryId: ids.fruit, fill: { content: "product", productId: apple, quantity: 100 } });
    // The 15th, on its own: grains moved first.
    const [main15, salad15, grains15] = slotIds("2026-11-15");
    await updateMeal(db, id("2026-11-15"), UNCHANGED, { removed: [], order: [grains15!, main15!, salad15!], slotCategories: [], added: [] });
    // The 13th, a Friday, has a fruit slot of its own before it is changed.
    await addMealSlot(db, id("2026-11-13"), { slotCategoryId: ids.fruit, fill: { content: "empty" } });
    const [main13, salad13, grains13, fruit13] = (await getMeal(db, id("2026-11-13")))!.slots.map((slot) => slot.id);

    // Salad removed, grains moved first, main dish made a soup.
    const saved = await updateMeal(
      db,
      id("2026-11-13"),
      UNCHANGED,
      { removed: [salad13!], order: [grains13!, main13!, fruit13!], slotCategories: [{ slotId: main13!, slotCategoryId: ids.soup }], added: [] },
      { scope: "following" },
    );

    expect(saved).toBe(true);
    const asChanged = [["grains", "empty"], ["soup", "empty"], ["fruit", "empty"]];
    expect(await slotsOf(id("2026-11-13"), names)).toEqual(asChanged);
    // Food stays with the series slot it came from; a slot of its own goes, with its food.
    expect(await slotsOf(id("2026-11-14"), names)).toEqual([["grains", "empty"], ["soup", "Slot Stew"], ["fruit", "empty"]]);
    expect(await slotsOf(id("2026-11-15"), names)).toEqual(asChanged);
    expect(await slotsOf(id("2026-11-22"), names)).toEqual(asChanged);
    // Earlier, Skipped and Confirmed Meals never change.
    const asStarted = [["main_dish", "empty"], ["salad", "empty"], ["grains", "empty"]];
    expect(await slotsOf(id("2026-11-09"), names)).toEqual(asStarted);
    expect(await slotsOf(id("2026-11-10"), names)).toEqual(asStarted);
    expect(await slotsOf(id("2026-11-11"), names)).toEqual([["main_dish", "Slot Stew"], ["salad", "empty"], ["grains", "empty"]]);
    expect(await slotsOf(id("2026-11-12"), names)).toEqual(asStarted);
    // Later calculated repeats copy the series as changed.
    const [next] = (await listMeals(db, "2026-11-23", "2026-11-23")).filter((meal) => meal.name === "Slot Lunch");
    expect(await slotsOf(next!.id, names)).toEqual(asChanged);
  });

  it("\"this and all following\" with only the hour changed still makes later repeats' slots match the series", async () => {
    const dinnerId = await seededMealTypeId("dinner");
    const { ids, names } = await seriesCategories();
    await createMeal(
      db,
      { date: TODAY, hour: "19:00", name: "Slot Dinner", mealTypeId: dinnerId },
      [{ slotCategoryId: ids.soup, fill: { content: "empty" } }],
      [4],
    );
    const [first, second] = await shownNamed("Slot Dinner");
    await addMealSlot(db, second!.id, { slotCategoryId: ids.fruit, fill: { content: "empty" } });

    await updateMeal(db, first!.id, { hour: "20:00", name: "Slot Dinner", untracked: false }, undefined, { scope: "following" });

    expect(await slotsOf(second!.id, names)).toEqual([["soup", "empty"]]);
  });

  it("\"only this one\" changes only that Meal's slots, and later repeats keep the series' slots", async () => {
    const dinnerId = await seededMealTypeId("dinner");
    const { ids, names } = await seriesCategories();
    await createMeal(
      db,
      { date: TODAY, hour: "19:00", name: "Slot Supper", mealTypeId: dinnerId },
      [ids.soup, ids.main_dish].map((slotCategoryId) => ({ slotCategoryId, fill: { content: "empty" } as const })),
      [4],
    );
    const [first] = await shownNamed("Slot Supper");
    const [soup, main] = first!.slots.map((slot) => slot.id);

    await updateMeal(
      db,
      first!.id,
      { hour: "19:00", name: "Slot Supper", untracked: false },
      { removed: [soup!], order: [main!], slotCategories: [], added: [] },
      { scope: "this" },
    );

    const meals = await shownNamed("Slot Supper", "2026-12-06");
    expect(meals.map((meal) => meal.date)).toEqual([TODAY, "2026-11-19", "2026-11-26", "2026-12-03"]);
    expect(await slotsOf(first!.id, names)).toEqual([["main_dish", "empty"]]);
    for (const meal of meals.slice(1)) {
      expect(await slotsOf(meal.id, names)).toEqual([["soup", "empty"], ["main_dish", "empty"]]);
    }
  });

  // A daily series started on Monday the 9th with a main dish, its repeats
  // running to the 22nd: the 10th Skipped, the 12th Confirmed, and the 14th
  // with a fruit slot of its own.
  async function addedSlotSeries(name: string) {
    const lunchId = await seededMealTypeId("lunch");
    const categories = await seriesCategories();
    await createMeal(
      db,
      { ...UNCHANGED, name, date: "2026-11-09", mealTypeId: lunchId },
      [{ slotCategoryId: categories.ids.main_dish, fill: { content: "empty" } }],
      [1, 2, 3, 4, 5, 6, 7],
    );
    const byDate = new Map((await shownNamed(name)).map((meal) => [meal.date, meal]));
    const id = (date: string) => byDate.get(date)!.id;
    expect(await skipMeal(db, id("2026-11-10"), TODAY)).toBe(true);
    expect(await confirmMeal(db, id("2026-11-12"), { untracked: true, today: TODAY })).toEqual({ ok: true });
    await addMealSlot(db, id("2026-11-14"), { slotCategoryId: categories.ids.fruit, fill: { content: "empty" } });
    return { ...categories, id, slotIds: async (date: string) => (await getMeal(db, id(date)))!.slots.map((slot) => slot.id) };
  }

  // Edit Meal on the 13th: a soup slot with Broth added before its main dish.
  async function addSoupOnEditMeal(series: Awaited<ReturnType<typeof addedSlotSeries>>, name: string, scope: "this" | "following") {
    const broth = await seriesProduct(`${name} Broth`, series.ids.soup);
    const [main] = await series.slotIds("2026-11-13");
    const slot = { slotCategoryId: series.ids.soup, fill: { content: "product" as const, productId: broth, quantity: 300 } };
    return updateMeal(
      db,
      series.id("2026-11-13"),
      { ...UNCHANGED, name },
      { removed: [], order: ["new-1", main!], slotCategories: [], added: [{ key: "new-1", slot }] },
      { scope },
    );
  }

  it("a slot added on Edit Meal \"this and all following\" becomes a series slot, empty on every later Planned repeat", async () => {
    const series = await addedSlotSeries("Added Lunch");
    const { names, id } = series;

    expect(await addSoupOnEditMeal(series, "Added Lunch", "following")).toBe(true);

    expect(await slotsOf(id("2026-11-13"), names)).toEqual([["soup", "Added Lunch Broth"], ["main_dish", "empty"]]);
    // A later repeat takes the series' slots: its own fruit slot goes, as #186 has it.
    expect(await slotsOf(id("2026-11-14"), names)).toEqual([["soup", "empty"], ["main_dish", "empty"]]);
    expect(await slotsOf(id("2026-11-22"), names)).toEqual([["soup", "empty"], ["main_dish", "empty"]]);
    // Earlier, Skipped and Confirmed Meals never change.
    for (const date of ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"]) {
      expect(await slotsOf(id(date), names)).toEqual([["main_dish", "empty"]]);
    }
    // Later calculated repeats copy it.
    const [next] = (await listMeals(db, "2026-11-23", "2026-11-23")).filter((meal) => meal.name === "Added Lunch");
    expect(await slotsOf(next!.id, names)).toEqual([["soup", "empty"], ["main_dish", "empty"]]);
  });

  it("a slot added on Edit Meal \"only this one\" goes, with its food, on that Meal alone", async () => {
    const series = await addedSlotSeries("Added Brunch");
    const { names, id } = series;

    expect(await addSoupOnEditMeal(series, "Added Brunch", "this")).toBe(true);

    expect(await slotsOf(id("2026-11-13"), names)).toEqual([["soup", "Added Brunch Broth"], ["main_dish", "empty"]]);
    expect(await slotsOf(id("2026-11-14"), names)).toEqual([["main_dish", "empty"], ["fruit", "empty"]]);
    expect(await slotsOf(id("2026-11-15"), names)).toEqual([["main_dish", "empty"]]);
    const [next] = (await listMeals(db, "2026-11-23", "2026-11-23")).filter((meal) => meal.name === "Added Brunch");
    expect(await slotsOf(next!.id, names)).toEqual([["main_dish", "empty"]]);
  });
});

describe("changing \"Repeat on\" from a Meal of a Meal Series", () => {
  it("repeats on newly ticked days and drops newly unticked ones, from this Meal on", async () => {
    const [lunchId, mainDish] = await Promise.all([seededMealTypeId("lunch"), seededCategoryId("main_dish")]);
    // Started on Monday the 9th, so its repeats run from the 10th to the 20th.
    await createMeal(
      db,
      { date: "2026-11-09", hour: "12:00", name: "Desk Lunch", mealTypeId: lunchId },
      [{ slotCategoryId: mainDish, fill: { content: "empty" } }],
      [1, 2, 3, 4, 5],
    );
    const byDate = new Map((await shownNamed("Desk Lunch")).map((meal) => [meal.date, meal.id]));
    await updateMeal(db, byDate.get("2026-11-16")!, { hour: "14:00", name: "Desk Lunch", untracked: false });

    // From Friday the 13th: Tuesday unticked, Saturday ticked.
    const saved = await updateMeal(db, byDate.get("2026-11-13")!, { hour: "12:00", name: "Desk Lunch", untracked: false }, undefined, {
      repeatOn: [1, 3, 4, 5, 6],
    });

    expect(saved).toBe(true);
    const meals = await shownNamed("Desk Lunch");
    expect(meals.map((meal) => [meal.date, meal.hour, meal.repeats])).toEqual([
      ["2026-11-09", "12:00", [1, 3, 4, 5, 6]],
      ["2026-11-10", "12:00", [1, 3, 4, 5, 6]],
      ["2026-11-11", "12:00", [1, 3, 4, 5, 6]],
      ["2026-11-12", "12:00", [1, 3, 4, 5, 6]],
      ["2026-11-13", "12:00", [1, 3, 4, 5, 6]],
      ["2026-11-14", "12:00", [1, 3, 4, 5, 6]],
      ["2026-11-16", "14:00", [1, 3, 4, 5, 6]],
      ["2026-11-18", "12:00", [1, 3, 4, 5, 6]],
      ["2026-11-19", "12:00", [1, 3, 4, 5, 6]],
      ["2026-11-20", "12:00", [1, 3, 4, 5, 6]],
      ["2026-11-21", "12:00", [1, 3, 4, 5, 6]],
    ]);
    expect(meals[5]!.slots.map((slot) => [slot.slotCategoryId, slot.content])).toEqual([[mainDish, "empty"]]);
    // A new week repeats on the new days.
    const next = (await listMeals(db, "2026-11-23", "2026-11-29")).filter((meal) => meal.name === "Desk Lunch");
    expect(next.map((meal) => meal.date).sort()).toEqual(["2026-11-23", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28"]);
  });

  it("unticking every day on a calculated repeat ends the series from it, and it goes with no row", async () => {
    const dinnerId = await seededMealTypeId("dinner");
    await createMeal(db, { date: "2026-11-09", hour: "19:00", name: "Daily Stop", mealTypeId: dinnerId }, [], [1, 2, 3, 4, 5, 6, 7]);
    const byDate = new Map((await shownNamed("Daily Stop")).map((meal) => [meal.date, meal.id]));
    expect(await confirmMeal(db, byDate.get("2026-11-12")!, { untracked: true, today: TODAY })).toEqual({ ok: true });

    expect(
      await updateMeal(db, byDate.get("2026-11-13")!, { hour: "19:00", name: "Daily Stop", untracked: false }, undefined, {
        repeatOn: [],
      }),
    ).toBe(true);

    const left = await shownNamed("Daily Stop", "2026-12-06");
    expect(left.map((meal) => [meal.date, meal.status, meal.repeats])).toEqual([
      ["2026-11-09", "planned", [1, 2, 3, 4, 5, 6, 7]],
      ["2026-11-10", "planned", [1, 2, 3, 4, 5, 6, 7]],
      ["2026-11-11", "planned", [1, 2, 3, 4, 5, 6, 7]],
      ["2026-11-12", "confirmed", [1, 2, 3, 4, 5, 6, 7]],
    ]);
    // Earlier Meals keep the ended series, as started.
    expect(left[0]!.series).toEqual({ startedOn: "2026-11-09", ended: true });
    expect((await mealsNamed("Daily Stop")).map((meal) => meal.date)).toEqual(["2026-11-09", "2026-11-12"]);
  });

  it("unticking every day on a stored Planned Meal ends the series from it, and deletes it", async () => {
    const dinnerId = await seededMealTypeId("dinner");
    await createMeal(db, { date: "2026-11-09", hour: "19:00", name: "Stored Stop", mealTypeId: dinnerId }, [], [1, 3, 5]);
    const byDate = new Map((await shownNamed("Stored Stop")).map((meal) => [meal.date, meal.id]));
    await updateMeal(db, byDate.get("2026-11-13")!, { hour: "20:00", name: "Stored Stop", untracked: false });
    const [row] = (await mealsNamed("Stored Stop")).filter((meal) => meal.date === "2026-11-13");

    await updateMeal(db, row!.id, { hour: "20:00", name: "Stored Stop", untracked: false }, undefined, { repeatOn: [] });

    expect(await getMeal(db, row!.id)).toBeUndefined();
    expect((await shownNamed("Stored Stop", "2026-12-06")).map((meal) => [meal.date, meal.series?.ended])).toEqual([
      ["2026-11-09", true],
      ["2026-11-11", true],
    ]);
  });

  it("keeps the starting Meal when \"Repeat on\" from it unticks its own weekday", async () => {
    const lunchId = await seededMealTypeId("lunch");
    // Thursday the 12th, repeating Thursdays.
    const meal = await createMeal(db, { date: TODAY, hour: "12:00", name: "Start Stays", mealTypeId: lunchId }, [], [4]);

    await updateMeal(db, meal.id, { hour: "12:00", name: "Start Stays", untracked: false }, undefined, { repeatOn: [2] });

    expect((await shownNamed("Start Stays")).map((one) => [one.date, one.repeats])).toEqual([
      [TODAY, [2]],
      ["2026-11-17", [2]],
    ]);
  });

  it("removes the series when the Meal unticking every day was its last", async () => {
    const lunchId = await seededMealTypeId("lunch");
    const meal = await createMeal(db, { date: "2026-11-22", hour: "12:00", name: "Last Sunday", mealTypeId: lunchId }, [], [7]);
    const seriesId = await seriesOf(meal.id);

    await updateMeal(db, meal.id, { hour: "12:00", name: "Last Sunday", untracked: false }, undefined, {
      repeatOn: [],
    });

    expect((await getMeal(db, meal.id))!.repeats).toBeNull();
    expect(await getMealSeriesRule(db, seriesId)).toBeUndefined();
  });
});

describe("the rule a Meal Series is stored as", () => {
  it("starts with a version from the starting Meal's day, copying its days, hour, name, Untracked and Slot Categories", async () => {
    const [mainDish, grains] = await Promise.all([seededCategoryId("main_dish"), seededCategoryId("grains")]);
    const dinnerId = await seededMealTypeId("dinner");
    const meal = await createMeal(
      db,
      { date: TODAY, hour: "19:30", name: "Rule Start", mealTypeId: dinnerId, untracked: true },
      [mainDish, grains].map((slotCategoryId) => ({ slotCategoryId, fill: { content: "empty" } as const })),
      [5, 1],
    );

    expect(await getMealSeriesRule(db, await seriesOf(meal.id))).toMatchObject({
      mealTypeId: dinnerId,
      versions: [
        { startsOn: TODAY, weekdays: [1, 5], hour: "19:30", name: "Rule Start", untracked: true, slotCategoryIds: [mainDish, grains] },
      ],
      deleted: [],
    });
  });

  it("adds a version from the Meal's day on a \"Repeat on\" change, which a second change from that day replaces", async () => {
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(db, { date: TODAY, hour: "12:00", name: "Rule Days", mealTypeId: lunchId }, [], [1]);
    const monday = (await shownNamed("Rule Days")).find((meal) => meal.date === "2026-11-16")!;
    const unchanged = { hour: "12:00", name: "Rule Days", untracked: false };

    await updateMeal(db, monday.id, unchanged, undefined, { repeatOn: [1, 2] });
    await updateMeal(db, monday.id, unchanged, undefined, { repeatOn: [1, 3] });

    const rule = await getMealSeriesRule(db, await seriesOf(monday.id));
    expect(rule!.versions.map(({ startsOn, weekdays }) => [startsOn, weekdays])).toEqual([
      [TODAY, [1]],
      ["2026-11-16", [1, 3]],
    ]);
  });

  it("adds no version when \"Repeat on\" is saved with the days its Meals show", async () => {
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(db, { date: TODAY, hour: "12:00", name: "Rule Same", mealTypeId: lunchId }, [], [1, 5]);
    const byDate = new Map((await shownNamed("Rule Same")).map((meal) => [meal.date, meal]));
    const unchanged = { hour: "12:00", name: "Rule Same", untracked: false };
    await updateMeal(db, byDate.get("2026-11-20")!.id, unchanged, undefined, { repeatOn: [5] });

    // The 13th shows the series' days, Friday only, and is saved with them.
    await updateMeal(db, byDate.get("2026-11-13")!.id, { ...unchanged, hour: "12:30" }, undefined, {
      repeatOn: [5],
    });

    const rule = await getMealSeriesRule(db, await seriesOf(byDate.get(TODAY)!.id));
    expect(rule!.versions.map(({ startsOn, weekdays }) => [startsOn, weekdays])).toEqual([
      [TODAY, [1, 5]],
      ["2026-11-20", [5]],
    ]);
  });

  it("adds a version from the Meal's day on \"this and all following\", keeping the days in force then", async () => {
    const [mainDish, soup] = await Promise.all([seededCategoryId("main_dish"), seededCategoryId("soup")]);
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(
      db,
      { date: TODAY, hour: "12:00", name: "Rule Edit", mealTypeId: lunchId },
      [{ slotCategoryId: mainDish, fill: { content: "empty" } }],
      [5],
    );
    const friday = (await shownNamed("Rule Edit")).find((meal) => meal.date === "2026-11-20")!;

    await updateMeal(
      db,
      friday.id,
      { hour: "13:15", name: "Rule Edited", untracked: true },
      { removed: [], order: [friday.slots[0]!.id], slotCategories: [{ slotId: friday.slots[0]!.id, slotCategoryId: soup }], added: [] },
      { scope: "following" },
    );

    const rule = await getMealSeriesRule(db, await seriesOf(friday.id));
    expect(rule!.versions).toEqual([
      { startsOn: TODAY, weekdays: [5], hour: "12:00", name: "Rule Edit", untracked: false, slotCategoryIds: [mainDish] },
      { startsOn: "2026-11-20", weekdays: [5], hour: "13:15", name: "Rule Edited", untracked: true, slotCategoryIds: [soup] },
    ]);
  });

  it("gives later versions a \"this and all following\" change made from an earlier Meal, keeping their days", async () => {
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(db, { date: TODAY, hour: "12:00", name: "Rule Later", mealTypeId: lunchId }, [], [1, 5]);
    const byDate = new Map((await shownNamed("Rule Later")).map((meal) => [meal.date, meal]));
    await updateMeal(db, byDate.get("2026-11-20")!.id, { hour: "12:00", name: "Rule Later", untracked: false }, undefined, {
      repeatOn: [5],
    });

    await updateMeal(db, byDate.get("2026-11-13")!.id, { hour: "14:00", name: "Rule Later", untracked: false }, undefined, {
      scope: "following",
    });

    const rule = await getMealSeriesRule(db, await seriesOf(byDate.get("2026-11-13")!.id));
    expect(rule!.versions.map(({ startsOn, weekdays, hour }) => [startsOn, weekdays, hour])).toEqual([
      [TODAY, [1, 5], "12:00"],
      ["2026-11-13", [1, 5], "14:00"],
      ["2026-11-20", [5], "14:00"],
    ]);
  });

  it("ends with a version ticking no days from the Meal's day, and none after it", async () => {
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(db, { date: TODAY, hour: "12:00", name: "Rule End", mealTypeId: lunchId }, [], [1, 2]);
    const byDate = new Map((await shownNamed("Rule End")).map((meal) => [meal.date, meal]));
    const unchanged = { hour: "12:00", name: "Rule End", untracked: false };
    await updateMeal(db, byDate.get("2026-11-17")!.id, unchanged, undefined, { repeatOn: [2] });

    await deleteMeal(db, byDate.get("2026-11-16")!.id, "following");

    const rule = await getMealSeriesRule(db, await seriesOf(byDate.get(TODAY)!.id));
    expect(rule!.versions.map(({ startsOn, weekdays }) => [startsOn, weekdays])).toEqual([
      [TODAY, [1, 2]],
      ["2026-11-16", []],
    ]);
  });

  it("ends from the Meal's day when \"Repeat on\" unticks every day", async () => {
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(db, { date: TODAY, hour: "12:00", name: "Rule Untick", mealTypeId: lunchId }, [], [3]);
    const [start, wednesday] = await shownNamed("Rule Untick");

    await updateMeal(db, wednesday!.id, { hour: "12:00", name: "Rule Untick", untracked: false }, undefined, {
      repeatOn: [],
    });

    const rule = await getMealSeriesRule(db, await seriesOf(start!.id));
    expect(rule!.versions.map(({ startsOn, weekdays }) => [startsOn, weekdays])).toEqual([
      [TODAY, [3]],
      ["2026-11-18", []],
    ]);
  });

  it("marks the day of a repeat deleted with \"only this one\"", async () => {
    const lunchId = await seededMealTypeId("lunch");
    await createMeal(db, { date: TODAY, hour: "12:00", name: "Rule Mark", mealTypeId: lunchId }, [], [1, 3]);
    const byDate = new Map((await shownNamed("Rule Mark")).map((meal) => [meal.date, meal]));

    await deleteMeal(db, byDate.get("2026-11-18")!.id, "this");
    await deleteMeal(db, byDate.get("2026-11-16")!.id, "this");

    const rule = await getMealSeriesRule(db, await seriesOf(byDate.get(TODAY)!.id));
    expect(rule!.deleted).toEqual(["2026-11-16", "2026-11-18"]);
  });
});

describe("acting on a calculated repeat", () => {
  // Started on Thursday the 12th, repeating Mon, Wed, Fri: no repeat is
  // stored, so the 13th, 16th, 18th and 20th are calculated.
  async function startSeries(name: string) {
    const [mainDish, grains] = await Promise.all([seededCategoryId("main_dish"), seededCategoryId("grains")]);
    const dinnerId = await seededMealTypeId("dinner");
    const meal = await createMeal(
      db,
      { date: TODAY, hour: "19:30", name, mealTypeId: dinnerId, untracked: false },
      [mainDish, grains].map((slotCategoryId) => ({ slotCategoryId, fill: { content: "empty" } as const })),
      [1, 3, 5],
    );
    const seriesId = await seriesOf(meal.id);
    return { meal, seriesId, dinnerId, mainDish, grains, repeat: (date: string) => repeatId(seriesId, date) };
  }

  const stored = async (name: string) =>
    (await mealsNamed(name, "2026-11-30")).map((meal) => [meal.date, meal.status, meal.hour, meal.untracked]);

  it("reads as the version in force that day, every slot empty, until a row is written", async () => {
    const { meal: starting, repeat, dinnerId, mainDish, grains } = await startSeries("Read Repeat");

    const meal = await getMeal(db, repeat("2026-11-16"));

    expect(meal).toMatchObject({
      id: repeat("2026-11-16"),
      date: "2026-11-16",
      hour: "19:30",
      name: "Read Repeat",
      mealTypeId: dinnerId,
      status: "planned",
      untracked: false,
      repeats: [1, 3, 5],
      series: { startedOn: TODAY, ended: false },
    });
    expect(meal!.slots.map((slot) => [slot.id, slot.slotCategoryId, slot.content])).toEqual([
      [repeatSlotId(repeat("2026-11-16"), 0), mainDish, "empty"],
      [repeatSlotId(repeat("2026-11-16"), 1), grains, "empty"],
    ]);
    // Tuesday is not ticked; the 12th has the starting Meal's row.
    expect(await getMeal(db, repeat("2026-11-17"))).toBeUndefined();
    expect((await getMeal(db, repeat(TODAY)))!.id).toBe(starting.id);
  });

  it("Confirm writes its row, then Confirms it", async () => {
    const { repeat, seriesId } = await startSeries("Confirm Repeat");

    expect(await confirmMeal(db, repeat("2026-11-16"), { untracked: false, today: "2026-11-16" })).toEqual({ ok: true });
    expect(await confirmMeal(db, repeat("2026-11-18"), { untracked: true, today: "2026-11-18" })).toEqual({ ok: true });

    expect(await stored("Confirm Repeat")).toEqual([
      [TODAY, "planned", "19:30", false],
      ["2026-11-16", "confirmed", "19:30", false],
      ["2026-11-18", "confirmed", "19:30", true],
    ]);
    const [, confirmed] = await mealsNamed("Confirm Repeat");
    expect(confirmed!.slots.map((slot) => slot.content)).toEqual(["empty", "empty"]);
    expect((await getMeal(db, repeat("2026-11-16")))!.id).toBe(confirmed!.id);
    expect((await getMealSeriesRule(db, seriesId))!.versions).toHaveLength(1);
  });

  it("two Confirms at once write one row", async () => {
    const { repeat } = await startSeries("Twice Repeat");

    const results = await Promise.all(
      [0, 1].map(() => confirmMeal(db, repeat("2026-11-13"), { untracked: false, today: "2026-11-13" })),
    );

    expect(results).toEqual(expect.arrayContaining([{ ok: true }, { ok: false, error: "notConfirmable" }]));
    expect(await stored("Twice Repeat")).toEqual([
      [TODAY, "planned", "19:30", false],
      ["2026-11-13", "confirmed", "19:30", false],
    ]);
  });

  it("Confirm or Skip before its day writes nothing", async () => {
    const { repeat } = await startSeries("Early Repeat");

    expect(await confirmMeal(db, repeat("2026-11-16"), { untracked: false, today: TODAY })).toEqual({
      ok: false,
      error: "notConfirmable",
    });
    expect(await skipMeal(db, repeat("2026-11-16"), TODAY)).toBe(false);
    expect(await stored("Early Repeat")).toEqual([[TODAY, "planned", "19:30", false]]);
  });

  it("Skip writes its row, then Skips it", async () => {
    const { repeat } = await startSeries("Skip Repeat");

    expect(await skipMeal(db, repeat("2026-11-13"), "2026-11-16")).toBe(true);

    expect(await stored("Skip Repeat")).toEqual([
      [TODAY, "planned", "19:30", false],
      ["2026-11-13", "skipped", "19:30", false],
    ]);
  });

  it("a day that is not a repeat writes nothing", async () => {
    const { repeat, seriesId } = await startSeries("No Repeat");
    await deleteMeal(db, repeat("2026-11-16"), "this");

    expect(await skipMeal(db, repeat("2026-11-17"), "2026-11-20")).toBe(false);
    expect(await skipMeal(db, repeat("2026-11-16"), "2026-11-20")).toBe(false);
    expect(await updateMeal(db, repeat("2026-11-17"), { hour: "08:00", name: "No Repeat", untracked: false })).toBe(false);
    expect(await stored("No Repeat")).toEqual([[TODAY, "planned", "19:30", false]]);
    expect((await getMealSeriesRule(db, seriesId))!.deleted).toEqual(["2026-11-16"]);
  });

  it("Edit Meal \"only this one\" writes its row with the changes, and the series stays as it was", async () => {
    const { repeat, seriesId } = await startSeries("Edit One Repeat");
    const vegetables = await seededCategoryId("vegetables");
    const before = await getMealSeriesRule(db, seriesId);
    const [first, second] = (await getMeal(db, repeat("2026-11-16")))!.slots;

    expect(
      await updateMeal(
        db,
        repeat("2026-11-16"),
        { hour: "20:15", name: "Just Monday", untracked: true },
        { removed: [first!.id], order: [second!.id], slotCategories: [{ slotId: second!.id, slotCategoryId: vegetables }], added: [] },
      ),
    ).toBe(true);

    const rows = await mealsNamed("Just Monday");
    expect(rows.map((meal) => [meal.date, meal.hour, meal.untracked, meal.repeats])).toEqual([
      ["2026-11-16", "20:15", true, [1, 3, 5]],
    ]);
    expect(rows[0]!.slots.map((slot) => slot.slotCategoryId)).toEqual([vegetables]);
    expect(await getMealSeriesRule(db, seriesId)).toEqual(before);
    expect((await getMeal(db, repeat("2026-11-18")))!.slots.map((slot) => slot.slotCategoryId)).not.toContain(vegetables);
    expect((await getMeal(db, repeat("2026-11-18")))!.slots).toHaveLength(2);
  });

  it("Edit Meal \"this and all following\" from a repeat dated D changes the repeats from D and leaves the ones before", async () => {
    const { repeat, seriesId } = await startSeries("Following Repeat");
    // A stored Planned row after D is rewritten; a Confirmed one is not.
    await updateMeal(db, repeat("2026-11-20"), { hour: "18:00", name: "Following Repeat", untracked: false });
    expect(await confirmMeal(db, repeat("2026-11-23"), { untracked: false, today: "2026-11-23" })).toEqual({ ok: true });

    await updateMeal(db, repeat("2026-11-16"), { hour: "21:00", name: "Following Repeat", untracked: true }, undefined, {
      scope: "following",
    });

    expect((await getMeal(db, repeat("2026-11-13")))).toMatchObject({ hour: "19:30", untracked: false });
    expect((await getMeal(db, repeat("2026-11-18")))).toMatchObject({ hour: "21:00", untracked: true });
    expect((await getMeal(db, repeat("2026-11-25")))).toMatchObject({ hour: "21:00", untracked: true });
    expect(await stored("Following Repeat")).toEqual([
      [TODAY, "planned", "19:30", false],
      ["2026-11-16", "planned", "21:00", true],
      ["2026-11-20", "planned", "21:00", true],
      ["2026-11-23", "confirmed", "19:30", false],
    ]);
    expect((await getMealSeriesRule(db, seriesId))!.versions.map((v) => [v.startsOn, v.hour, v.weekdays])).toEqual([
      [TODAY, "19:30", [1, 3, 5]],
      ["2026-11-16", "21:00", [1, 3, 5]],
    ]);
  });

  it("\"Repeat on\" from a repeat dated D changes the days from D and leaves the repeats before", async () => {
    const { repeat, seriesId } = await startSeries("Days Repeat");

    await updateMeal(db, repeat("2026-11-18"), { hour: "19:30", name: "Days Repeat", untracked: false }, undefined, {
      repeatOn: [2, 3, 4],
    });

    // Monday the 16th repeats as before; Wednesday the 18th, still ticked,
    // gets its row; Tuesdays and Thursdays repeat from then on.
    for (const date of ["2026-11-13", "2026-11-16", "2026-11-18", "2026-11-19", "2026-11-24", "2026-11-25"]) {
      expect(await getMeal(db, repeat(date)), date).toBeDefined();
    }
    for (const date of ["2026-11-17", "2026-11-20", "2026-11-23"]) {
      expect(await getMeal(db, repeat(date)), date).toBeUndefined();
    }
    expect(await stored("Days Repeat")).toEqual([
      [TODAY, "planned", "19:30", false],
      ["2026-11-18", "planned", "19:30", false],
    ]);
    expect((await getMealSeriesRule(db, seriesId))!.versions.map((v) => [v.startsOn, v.weekdays])).toEqual([
      [TODAY, [1, 3, 5]],
      ["2026-11-18", [2, 3, 4]],
    ]);
  });

  it("\"Repeat on\" unticking a repeat's own weekday writes no row, and the repeat is gone", async () => {
    const { repeat, seriesId } = await startSeries("Untick Own Day");

    expect(
      await updateMeal(db, repeat("2026-11-18"), { hour: "19:30", name: "Untick Own Day", untracked: false }, undefined, {
        repeatOn: [2, 4],
      }),
    ).toBe(true);

    expect(await getMeal(db, repeat("2026-11-18"))).toBeUndefined();
    for (const date of ["2026-11-13", "2026-11-16", "2026-11-19", "2026-11-24"]) {
      expect(await getMeal(db, repeat(date)), date).toBeDefined();
    }
    expect(await stored("Untick Own Day")).toEqual([[TODAY, "planned", "19:30", false]]);
    expect(await getMealSeriesRule(db, seriesId)).toMatchObject({
      versions: [
        { startsOn: TODAY, weekdays: [1, 3, 5] },
        { startsOn: "2026-11-18", weekdays: [2, 4] },
      ],
      deleted: [],
    });
  });

  it("\"Repeat on\" unticking a repeat's own weekday with \"this and all following\" still gives later repeats the other changes", async () => {
    const { repeat, seriesId } = await startSeries("Untick With Hour");

    await updateMeal(db, repeat("2026-11-18"), { hour: "21:00", name: "Untick With Hour", untracked: true }, undefined, {
      repeatOn: [2, 4],
      scope: "following",
    });

    expect(await getMeal(db, repeat("2026-11-18"))).toBeUndefined();
    expect(await getMeal(db, repeat("2026-11-16"))).toMatchObject({ hour: "19:30", untracked: false });
    expect(await getMeal(db, repeat("2026-11-19"))).toMatchObject({ hour: "21:00", untracked: true });
    expect(await stored("Untick With Hour")).toEqual([[TODAY, "planned", "19:30", false]]);
    expect((await getMealSeriesRule(db, seriesId))!.versions.map((v) => [v.startsOn, v.hour, v.weekdays])).toEqual([
      [TODAY, "19:30", [1, 3, 5]],
      ["2026-11-18", "21:00", [2, 4]],
    ]);
  });

  it("\"Repeat on\" unticking a stored Planned Meal's own weekday deletes it, food included; Confirmed and Skipped ones on unticked days stay", async () => {
    const { repeat, seriesId, mainDish } = await startSeries("Untick Stored Day");
    const product = await createProduct(db, { name: "Untick Stew", defaultUnit: "g", density: null, packSize: null, categoryIds: [mainDish] });
    if (!product.ok) throw new Error(product.error);
    await fillMealSlot(db, repeatSlotId(repeat("2026-11-18"), 0), { content: "product", productId: product.product.id, quantity: 200 });
    expect(await confirmMeal(db, repeat("2026-11-25"), { untracked: false, today: "2026-11-25" })).toEqual({ ok: true });
    await skipMeal(db, repeat("2026-11-30"), "2026-11-30");
    const [row] = (await mealsNamed("Untick Stored Day")).filter((meal) => meal.date === "2026-11-18");

    await updateMeal(db, row!.id, { hour: "19:30", name: "Untick Stored Day", untracked: false }, undefined, {
      repeatOn: [5],
    });

    expect(await getMeal(db, row!.id)).toBeUndefined();
    expect(await getMeal(db, repeat("2026-11-18"))).toBeUndefined();
    expect(await stored("Untick Stored Day")).toEqual([
      [TODAY, "planned", "19:30", false],
      ["2026-11-25", "confirmed", "19:30", false],
      ["2026-11-30", "skipped", "19:30", false],
    ]);
    expect((await getMealSeriesRule(db, seriesId))!.deleted).toEqual([]);
  });

  it("Delete \"only this one\" writes a deleted mark and no row, and the series stays", async () => {
    const { repeat, seriesId } = await startSeries("Delete One Repeat");

    await deleteMeal(db, repeat("2026-11-16"), "this");

    expect(await getMeal(db, repeat("2026-11-16"))).toBeUndefined();
    expect(await getMeal(db, repeat("2026-11-18"))).toBeDefined();
    expect(await stored("Delete One Repeat")).toEqual([[TODAY, "planned", "19:30", false]]);
    expect((await getMealSeriesRule(db, seriesId))!.deleted).toEqual(["2026-11-16"]);
  });

  it("Delete \"this and all following\" ends the series from D and leaves the repeats before", async () => {
    const { repeat, seriesId } = await startSeries("Delete Following Repeat");
    await skipMeal(db, repeat("2026-11-20"), "2026-11-20");
    await updateMeal(db, repeat("2026-11-23"), { hour: "18:00", name: "Delete Following Repeat", untracked: false });

    await deleteMeal(db, repeat("2026-11-18"), "following");

    expect(await getMeal(db, repeat("2026-11-16"))).toBeDefined();
    expect(await getMeal(db, repeat("2026-11-18"))).toBeUndefined();
    expect(await getMeal(db, repeat("2026-11-25"))).toBeUndefined();
    // The Skipped row stays; the later Planned one goes.
    expect(await stored("Delete Following Repeat")).toEqual([
      [TODAY, "planned", "19:30", false],
      ["2026-11-20", "skipped", "19:30", false],
    ]);
    expect((await getMealSeriesRule(db, seriesId))!.versions.map((v) => [v.startsOn, v.weekdays])).toEqual([
      [TODAY, [1, 3, 5]],
      ["2026-11-18", []],
    ]);
  });

  it("keeps a series whose last row is deleted while it has calculated repeats left", async () => {
    const { meal, repeat, seriesId } = await startSeries("Kept Repeat");

    await deleteMeal(db, meal.id, "this");

    expect(await getMealSeriesRule(db, seriesId)).toBeDefined();
    expect(await getMeal(db, repeat("2026-11-16"))).toBeDefined();
  });

  it("keeps an ended series with calculated repeats left before its end, and removes it once none are", async () => {
    const { meal, repeat, seriesId } = await startSeries("Ended Repeat");
    // Ends from Monday the 16th; the 13th is still calculated.
    await deleteMeal(db, repeat("2026-11-16"), "following");

    await deleteMeal(db, meal.id, "this");
    expect(await getMealSeriesRule(db, seriesId)).toBeDefined();

    await deleteMeal(db, repeat("2026-11-13"), "this");
    expect(await getMealSeriesRule(db, seriesId)).toBeUndefined();
  });
});

describe("a slot action on a calculated repeat", () => {
  // Started on Thursday the 12th, repeating Mon, Wed, Fri, with a main dish
  // and a grains slot: the 13th, 16th, 18th and 20th are calculated.
  async function startSeries(name: string) {
    const [mainDish, grains] = await Promise.all([seededCategoryId("main_dish"), seededCategoryId("grains")]);
    const meal = await createMeal(
      db,
      { date: TODAY, hour: "19:30", name, mealTypeId: await seededMealTypeId("dinner"), untracked: false },
      [mainDish, grains].map((slotCategoryId) => ({ slotCategoryId, fill: { content: "empty" } as const })),
      [1, 3, 5],
    );
    const seriesId = await seriesOf(meal.id);
    const repeat = (date: string) => repeatId(seriesId, date);
    const slot = (date: string, position: number) => repeatSlotId(repeat(date), position);
    return { meal, mainDish, grains, repeat, slot };
  }

  async function product(name: string, categoryId: string): Promise<string> {
    const result = await createProduct(db, { name, defaultUnit: "g", density: null, packSize: null, categoryIds: [categoryId] });
    if (!result.ok) throw new Error(result.error);
    return result.product.id;
  }

  // Each stored row of the series named `name` after the starting Meal: its
  // day and its slots' Slot Category and content.
  async function rows(name: string) {
    return (await mealsNamed(name, "2026-11-30"))
      .filter((meal) => meal.date !== TODAY)
      .map((meal) => [meal.date, meal.slots.map((slot) => [slot.slotCategoryId, slot.content])]);
  }

  it("says what checking a change to its slot needs, before any row is written", async () => {
    const { grains, slot } = await startSeries("Context Repeat");

    expect(await getMealSlotContext(db, slot("2026-11-16", 1))).toEqual({
      slotCategoryId: grains,
      allowsLeftovers: true,
      meal: { status: "planned", date: "2026-11-16" },
    });
    expect(await getMealSlotContext(db, slot("2026-11-16", 2))).toBeUndefined();
    expect(await getMealSlotContext(db, slot("2026-11-17", 0))).toBeUndefined();
    expect(await rows("Context Repeat")).toEqual([]);
  });

  it("says what checking a change to its slot needs from its row once written, even after a slot before it went", async () => {
    const { grains, slot } = await startSeries("Context Row Repeat");
    await removeMealSlot(db, slot("2026-11-16", 0));

    expect(await getMealSlotContext(db, slot("2026-11-16", 1))).toEqual({
      slotCategoryId: grains,
      allowsLeftovers: true,
      meal: { status: "planned", date: "2026-11-16" },
    });
    expect(await getMealSlotContext(db, slot("2026-11-16", 0))).toBeUndefined();
  });

  it("filling one slot writes its row, then fills the slot at that position", async () => {
    const { mainDish, grains, slot } = await startSeries("Fill Repeat");
    const rice = await product("Repeat Rice", grains);

    await fillMealSlot(db, slot("2026-11-16", 1), { content: "product", productId: rice, quantity: 80 });

    expect(await rows("Fill Repeat")).toEqual([["2026-11-16", [[mainDish, "empty"], [grains, "product"]]]]);
  });

  it("two slot fills at once on the same repeat write one row", async () => {
    const { mainDish, grains, slot } = await startSeries("Twice Fill Repeat");
    const [stew, rice] = await Promise.all([product("Twice Stew", mainDish), product("Twice Rice", grains)]);

    await Promise.all([
      fillMealSlot(db, slot("2026-11-16", 0), { content: "product", productId: stew, quantity: 200 }),
      fillMealSlot(db, slot("2026-11-16", 1), { content: "product", productId: rice, quantity: 80 }),
    ]);

    expect(await rows("Twice Fill Repeat")).toEqual([["2026-11-16", [[mainDish, "product"], [grains, "product"]]]]);
  });

  it("Remove slot and a fill at once on the same repeat write one row, each on the slot it named", async () => {
    const { grains, slot } = await startSeries("Mixed Repeat");
    const rice = await product("Mixed Rice", grains);

    // Removing the first first, then filling the second, must not fill
    // whatever moved into the second's place.
    await removeMealSlot(db, slot("2026-11-16", 0));
    await fillMealSlot(db, slot("2026-11-16", 1), { content: "product", productId: rice, quantity: 80 });

    expect(await rows("Mixed Repeat")).toEqual([["2026-11-16", [[grains, "product"]]]]);
  });

  it("Empty writes its row, every slot empty", async () => {
    const { mainDish, grains, slot } = await startSeries("Empty Repeat");

    await fillMealSlot(db, slot("2026-11-13", 0), { content: "empty" });

    expect(await rows("Empty Repeat")).toEqual([["2026-11-13", [[mainDish, "empty"], [grains, "empty"]]]]);
  });

  it("Change Slot Category writes its row, then changes that slot only", async () => {
    const { mainDish, grains, slot, repeat } = await startSeries("Category Repeat");
    const vegetables = await seededCategoryId("vegetables");

    await setMealSlotCategory(db, slot("2026-11-18", 1), vegetables);

    expect(await rows("Category Repeat")).toEqual([["2026-11-18", [[mainDish, "empty"], [vegetables, "empty"]]]]);
    expect((await getMeal(db, repeat("2026-11-20")))!.slots.map((one) => one.slotCategoryId)).toEqual([mainDish, grains]);
  });

  it("Remove slot writes its row, then removes the slot at that position", async () => {
    const { grains, slot, repeat } = await startSeries("Remove Repeat");

    await removeMealSlot(db, slot("2026-11-16", 0));

    expect(await rows("Remove Repeat")).toEqual([["2026-11-16", [[grains, "empty"]]]]);
    // The next repeat keeps both.
    expect((await getMeal(db, repeat("2026-11-18")))!.slots).toHaveLength(2);
  });

  it("Add slot writes its row, then adds the slot after its others", async () => {
    const { mainDish, grains, repeat } = await startSeries("Add Repeat");
    const fruit = await seededCategoryId("fruit");
    const apple = await product("Repeat Apple", fruit);

    await addMealSlot(db, repeat("2026-11-20"), { slotCategoryId: fruit, fill: { content: "product", productId: apple, quantity: 100 } });

    expect(await rows("Add Repeat")).toEqual([
      ["2026-11-20", [[mainDish, "empty"], [grains, "empty"], [fruit, "product"]]],
    ]);
  });

  it("a slot of a stored row by its made-up id acts on the row, writing no other", async () => {
    const { mainDish, grains, slot } = await startSeries("Stored Repeat");
    const rice = await product("Stored Rice", grains);
    await fillMealSlot(db, slot("2026-11-16", 0), { content: "empty" });

    await fillMealSlot(db, slot("2026-11-16", 1), { content: "product", productId: rice, quantity: 80 });

    expect(await rows("Stored Repeat")).toEqual([["2026-11-16", [[mainDish, "empty"], [grains, "product"]]]]);
  });

  it("a slot of a day that is not a repeat, or past its last slot, writes nothing", async () => {
    const { grains, slot, repeat } = await startSeries("No Slot Repeat");
    const rice = await product("No Slot Rice", grains);
    await deleteMeal(db, repeat("2026-11-16"), "this");

    await fillMealSlot(db, slot("2026-11-16", 1), { content: "product", productId: rice, quantity: 80 });
    await fillMealSlot(db, slot("2026-11-17", 1), { content: "product", productId: rice, quantity: 80 });
    await setMealSlotCategory(db, slot("2026-11-17", 0), grains);
    await removeMealSlot(db, slot("2026-11-17", 0));
    await addMealSlot(db, repeat("2026-11-17"), { slotCategoryId: grains, fill: { content: "empty" } });

    expect(await rows("No Slot Repeat")).toEqual([]);
  });

  it("Fill empty slots across several repeats and a stored Meal writes one row per repeat, and gives back the stored slot ids", async () => {
    const { meal, mainDish, grains, slot } = await startSeries("Fill All Repeat");
    const [stew, rice] = await Promise.all([product("Fill All Stew", mainDish), product("Fill All Rice", grains)]);
    const starting = (await getMeal(db, meal.id))!.slots;
    const stewFill = { content: "product", productId: stew, quantity: 200 } as const;
    const riceFill = { content: "product", productId: rice, quantity: 80 } as const;

    const written = await fillEmptyMealSlots(db, [
      { slotId: starting[0]!.id, fill: stewFill },
      { slotId: slot("2026-11-16", 0), fill: stewFill },
      { slotId: slot("2026-11-18", 1), fill: riceFill },
      { slotId: slot("2026-11-16", 1), fill: riceFill },
    ]);

    expect(await rows("Fill All Repeat")).toEqual([
      ["2026-11-16", [[mainDish, "product"], [grains, "product"]]],
      ["2026-11-18", [[mainDish, "empty"], [grains, "product"]]],
    ]);
    const [, monday, wednesday] = await mealsNamed("Fill All Repeat");
    expect(written).toEqual([
      { slotId: starting[0]!.id, fill: stewFill },
      { slotId: monday!.slots[0]!.id, fill: stewFill },
      { slotId: wednesday!.slots[1]!.id, fill: riceFill },
      { slotId: monday!.slots[1]!.id, fill: riceFill },
    ]);
  });
});

describe("calculated repeats as every screen reads them", () => {
  // Started on Thursday the 12th, repeating Mon, Wed, Fri, with a main dish
  // slot: no repeat is stored, so every one is calculated.
  async function startSeries(name: string, untracked = false) {
    const mainDish = await seededCategoryId("main_dish");
    const meal = await createMeal(
      db,
      { date: TODAY, hour: "19:30", name, mealTypeId: await seededMealTypeId("dinner"), untracked },
      [{ slotCategoryId: mainDish, fill: { content: "empty" } }],
      [1, 3, 5],
    );
    const seriesId = await seriesOf(meal.id);
    return { meal, mainDish, seriesId, repeat: (date: string) => repeatId(seriesId, date) };
  }

  it("listMeals gives the stored Meals and every calculated repeat, never both on one day", async () => {
    const { meal, mainDish, repeat } = await startSeries("Listed Repeat");
    await confirmMeal(db, repeat("2026-11-16"), { untracked: false, today: "2026-11-16" });
    await deleteMeal(db, repeat("2026-11-18"), "this");

    const listed = (await listMeals(db, "2026-11-09", "2026-11-25")).filter((one) => one.name === "Listed Repeat");

    expect(listed.map((one) => [one.date, one.status]).sort()).toEqual([
      [TODAY, "planned"],
      ["2026-11-13", "planned"],
      ["2026-11-16", "confirmed"],
      ["2026-11-20", "planned"],
      ["2026-11-23", "planned"],
      ["2026-11-25", "planned"],
    ]);
    expect(listed.find((one) => one.date === TODAY)!.id).toBe(meal.id);
    expect(listed.find((one) => one.date === "2026-11-20")).toMatchObject({
      id: repeat("2026-11-20"),
      hour: "19:30",
      untracked: false,
      repeats: [1, 3, 5],
      series: { startedOn: TODAY, ended: false },
      mealType: { seedKey: "dinner" },
      slots: [{ id: repeatSlotId(repeat("2026-11-20"), 0), slotCategoryId: mainDish, content: "empty" }],
    });
  });

  it("listPlannedMealsBefore gives the Meals from the oldest day still asked about to before the day", async () => {
    const { repeat } = await startSeries("Unconfirmed Repeat");

    const listed = (await listPlannedMealsBefore(db, "2026-11-16", "2026-11-20")).filter(
      (one) => one.name === "Unconfirmed Repeat",
    );

    // The stored starting Meal on the 12th and the repeat on the 13th are
    // before the oldest day.
    expect(listed.map((one) => [one.id, one.status]).sort()).toEqual(
      [
        [repeat("2026-11-16"), "planned"],
        [repeat("2026-11-18"), "planned"],
      ].sort(),
    );
  });

  it("Projected Stock takes in every tracked calculated repeat from the oldest day still asked about to the day, every slot empty", async () => {
    const { repeat } = await startSeries("Projected Repeat");
    const { repeat: untracked } = await startSeries("Projected Untracked Repeat", true);

    const { meals: projected } = await loadStockProjection(db, "2026-11-13", "2026-11-16");

    const ids = projected.map((one) => one.id);
    expect(ids).toEqual(expect.arrayContaining([repeat("2026-11-13"), repeat("2026-11-16")]));
    expect(ids).not.toContain(repeat("2026-11-18"));
    const fromMonday = (await loadStockProjection(db, "2026-11-16", "2026-11-16")).meals.map((one) => one.id);
    expect(fromMonday).toContain(repeat("2026-11-16"));
    expect(fromMonday).not.toContain(repeat("2026-11-13"));
    expect(ids).not.toContain(untracked("2026-11-16"));
    expect(projected.find((one) => one.id === repeat("2026-11-16"))).toMatchObject({
      date: "2026-11-16",
      hour: "19:30",
      status: "planned",
      priority: expect.any(Number),
      slots: [{ id: repeatSlotId(repeat("2026-11-16"), 0), content: "empty" }],
    });
  });

  it("Suggestions take in the calculated repeats of their days only, every slot empty", async () => {
    const { repeat, mainDish } = await startSeries("Suggested Repeat");

    const { meals: near } = await loadSuggestionContext(db, "2000-01-01", "2026-11-16", "2026-11-18");

    const ids = near.map((one) => one.id);
    // No food, so neither variety nor Stock looks at an earlier one.
    expect(ids).toEqual(expect.arrayContaining([repeat("2026-11-16"), repeat("2026-11-18")]));
    expect(ids).not.toContain(repeat("2026-11-13"));
    expect(ids).not.toContain(repeat("2026-11-20"));
    expect(near.find((one) => one.id === repeat("2026-11-18"))).toMatchObject({
      status: "planned",
      slots: [{ id: repeatSlotId(repeat("2026-11-18"), 0), slotCategoryId: mainDish, content: "empty", food: null }],
    });
  });

  it("the stock uncertain banner counts the calculated repeats from the oldest day still asked about, using no Products", async () => {
    const days = ["2026-11-13", "2026-11-16", "2026-11-18", "2026-11-20"];
    const perDay = async () => {
      const candidates = await listUncertainCandidates(db, "2026-11-16", "2026-11-19");
      return days.map((day) => candidates.filter((one) => one.date === day).length);
    };
    const before = await perDay();

    await startSeries("Uncertain Repeat");

    const after = await perDay();
    // One more on each ticked day from the 16th to before the 19th.
    expect(after.map((count, index) => count - before[index]!)).toEqual([0, 1, 1, 0]);
    expect(await listUncertainCandidates(db, "2026-11-16", "2026-11-19")).toContainEqual({
      status: "planned",
      date: "2026-11-18",
      untracked: false,
      productIds: [],
    });
  });

  it("what Confirm would take from Stock is nothing for a calculated repeat", async () => {
    const { repeat } = await startSeries("Takes Repeat");

    expect((await listConfirmTakes(db, [repeat("2026-11-16")])).get(repeat("2026-11-16"))).toEqual({
      ok: true,
      products: [],
    });
  });
});
