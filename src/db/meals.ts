import "server-only";
import { and, asc, eq, gt, gte, inArray, lt, lte, max, sql } from "drizzle-orm";
import {
  type MealChanges,
  type MealFormSlot,
  type MealSlotChanges,
  type MealSlotContent,
  type MealSlotFill,
  type MealStatus,
  type NewMealFields,
} from "@/core/meals";
import {
  parseRepeatId,
  parseRepeatSlotId,
  repeatId,
  repeatSlotId,
  versionInForce,
  type RepeatRef,
  type SeriesScope,
  type Weekday,
} from "@/core/meal-series";
import type { DefaultUnit } from "@/core/units";
import type { FoodCategory } from "./food-categories";
import type { Db } from "./index";
import type { MealType } from "./meal-types";
import {
  changeRepeatOn,
  deleteCalculatedRepeat,
  endMealSeries,
  getMealSeriesRule,
  isCalculatedRepeat,
  lockMealSeries,
  markRepeatDeleted,
  removeEmptyMealSeries,
  rewriteMealSeries,
  seriesMealOn,
  startMealSeries,
  storedMealId,
  storedSlotId,
  storedSlotIfAny,
} from "./meal-series";
import { listActiveProducts } from "./products";
import { finalCategoryIdsByRecipe, listActiveRecipes } from "./recipes";
import { foodCategories, mealSeries, mealSeriesVersions, mealSlots, meals, mealTypes, products, recipes } from "./schema";

// What a Meal Slot holds, with what its card needs of its Recipe or Product.
// That Recipe or Product may be Archived: the slot keeps it.
export type MealSlotFood =
  | { content: "empty" | "leftovers" }
  | { content: "recipe"; recipeId: string; portions: number; recipe: { name: string; archived: boolean } }
  | {
      content: "product";
      productId: string;
      quantity: number;
      product: { name: string; defaultUnit: DefaultUnit; archived: boolean };
    };

// A Meal Slot with what its card needs of its Slot Category and food. That
// category may be Archived: the slot keeps it until it is changed.
export type MealSlot = {
  id: string;
  slotCategoryId: string;
  slotCategory: Pick<FoodCategory, "seedKey" | "name"> & { archived: boolean };
} & MealSlotFood;

// A Meal as the planner shows it, with what its card needs of its Meal Type
// and its slots in order. That Meal Type may be Archived: the Meal keeps it.
// `repeats` are its Meal Series' days, Monday first, and `series` when the
// series started (its starting Meal's day) and whether it ended; both null if
// it has none. A calculated repeat of a series, with no row yet, has a
// made-up id (core's repeatId), and so do its slots (repeatSlotId).
export interface Meal extends NewMealFields {
  id: string;
  createdAt: Date;
  status: MealStatus;
  untracked: boolean;
  repeats: Weekday[] | null;
  series: MealSeriesState | null;
  mealType: Pick<MealType, "seedKey" | "name" | "allowsLeftovers"> & { archived: boolean };
  slots: MealSlot[];
}

// A Meal's Meal Series as its form needs it: the day it started (its
// starting Meal's, where its first version starts) and whether it ended.
export interface MealSeriesState {
  startedOn: string;
  ended: boolean;
}

function selectMeals(db: Db) {
  return db
    .select({
      id: meals.id,
      createdAt: meals.createdAt,
      date: meals.date,
      hour: meals.hour,
      name: meals.name,
      mealTypeId: meals.mealTypeId,
      status: meals.status,
      untracked: meals.untracked,
      // The days of its series' last version that ticks any.
      repeats: sql<Weekday[] | null>`(select v.weekdays from ${mealSeriesVersions} v where v.series_id = ${meals.seriesId} and cardinality(v.weekdays) > 0 order by v.starts_on desc limit 1)`,
      seriesStartedOn: sql<string | null>`(select min(v.starts_on)::text from ${mealSeriesVersions} v where v.series_id = ${meals.seriesId})`,
      // Whether its series' last version ticks no days.
      seriesEnded: sql<boolean | null>`(select cardinality(v.weekdays) = 0 from ${mealSeriesVersions} v where v.series_id = ${meals.seriesId} order by v.starts_on desc limit 1)`,
      mealType: {
        seedKey: mealTypes.seedKey,
        name: mealTypes.name,
        allowsLeftovers: mealTypes.allowsLeftovers,
        archived: sql<boolean>`${mealTypes.archivedAt} is not null`,
      },
    })
    .from(meals)
    .innerJoin(mealTypes, eq(meals.mealTypeId, mealTypes.id));
}

// Each Meal's slots in order, by Meal id.
async function slotsByMeal(db: Db, mealIds: string[]): Promise<Map<string, MealSlot[]>> {
  const byMeal = new Map<string, MealSlot[]>(mealIds.map((id) => [id, []]));
  if (mealIds.length === 0) return byMeal;
  const rows = await db
    .select({
      mealId: mealSlots.mealId,
      id: mealSlots.id,
      slotCategoryId: mealSlots.slotCategoryId,
      slotCategory: {
        seedKey: foodCategories.seedKey,
        name: foodCategories.name,
        archived: sql<boolean>`${foodCategories.archivedAt} is not null`,
      },
      content: mealSlots.content,
      recipeId: mealSlots.recipeId,
      portions: mealSlots.portions,
      recipeName: recipes.name,
      recipeArchived: sql<boolean>`${recipes.archivedAt} is not null`,
      productId: mealSlots.productId,
      quantity: mealSlots.quantity,
      productName: products.name,
      productDefaultUnit: products.defaultUnit,
      productArchived: sql<boolean>`${products.archivedAt} is not null`,
    })
    .from(mealSlots)
    .innerJoin(foodCategories, eq(mealSlots.slotCategoryId, foodCategories.id))
    .leftJoin(recipes, eq(mealSlots.recipeId, recipes.id))
    .leftJoin(products, eq(mealSlots.productId, products.id))
    .where(inArray(mealSlots.mealId, mealIds))
    .orderBy(asc(mealSlots.position));
  for (const { mealId, id, slotCategoryId, slotCategory, ...food } of rows) {
    byMeal.get(mealId)!.push({ id, slotCategoryId, slotCategory, ...toFood(food) });
  }
  return byMeal;
}

// The CHECKs on meal_slots guarantee the columns of the slot's content are
// set, and the references that its Recipe or Product exists.
function toFood(row: {
  content: MealSlotContent;
  recipeId: string | null;
  portions: number | null;
  recipeName: string | null;
  recipeArchived: boolean;
  productId: string | null;
  quantity: number | null;
  productName: string | null;
  productDefaultUnit: DefaultUnit | null;
  productArchived: boolean;
}): MealSlotFood {
  switch (row.content) {
    case "recipe":
      return {
        content: "recipe",
        recipeId: row.recipeId!,
        portions: row.portions!,
        recipe: { name: row.recipeName!, archived: row.recipeArchived },
      };
    case "product":
      return {
        content: "product",
        productId: row.productId!,
        quantity: row.quantity!,
        product: { name: row.productName!, defaultUnit: row.productDefaultUnit!, archived: row.productArchived },
      };
    default:
      return { content: row.content };
  }
}

// A Meal as selectMeals reads it, before its slots and series are added.
type MealRow = Omit<Meal, "slots" | "series"> & { seriesStartedOn: string | null; seriesEnded: boolean | null };

// Rows with their slots added. Postgres reads a `time` back as "HH:MM:SS";
// core works in "HH:MM".
async function toMeals(db: Db, rows: MealRow[]): Promise<Meal[]> {
  const slots = await slotsByMeal(db, rows.map((row) => row.id));
  return rows.map(({ seriesStartedOn, seriesEnded, ...row }) => ({
    ...row,
    hour: row.hour.slice(0, 5),
    series: seriesStartedOn === null ? null : { startedOn: seriesStartedOn, ended: seriesEnded === true },
    slots: slots.get(row.id)!,
  }));
}

// Every Meal from `from` to `to`, both included, in no order.
export async function listMeals(db: Db, from: string, to: string): Promise<Meal[]> {
  return toMeals(db, await selectMeals(db).where(and(gte(meals.date, from), lte(meals.date, to))));
}

// Every Meal stored as "planned" dated before `before`, in no order: the
// Unconfirmed Meals of any viewer whose date is `before` or earlier (spec
// "Platform").
export async function listPlannedMealsBefore(db: Db, before: string): Promise<Meal[]> {
  return toMeals(db, await selectMeals(db).where(and(eq(meals.status, "planned"), lt(meals.date, before))));
}

// A stored Meal by its id, or a calculated repeat by its made-up id: the
// series' row that day if it has one, else the repeat as calculated
// (calculatedRepeat). Undefined if there is neither.
export async function getMeal(db: Db, id: string): Promise<Meal | undefined> {
  const repeat = parseRepeatId(id);
  if (repeat) {
    const [row] = await db
      .select({ id: meals.id })
      .from(meals)
      .where(and(eq(meals.seriesId, repeat.seriesId), eq(meals.date, repeat.date)));
    return row ? getMeal(db, row.id) : calculatedRepeat(db, repeat);
  }
  const [meal] = await toMeals(db, await selectMeals(db).where(eq(meals.id, id)));
  return meal;
}

// A calculated repeat as the planner shows a Meal: the version of its series
// in force that day, Planned, every slot empty, with made-up ids. Undefined
// if the series doesn't repeat that day with no row.
async function calculatedRepeat(db: Db, repeat: RepeatRef): Promise<Meal | undefined> {
  if (!(await isCalculatedRepeat(db, repeat))) return undefined;
  const rule = (await getMealSeriesRule(db, repeat.seriesId))!;
  // Ties at one hour go to the Meal created first (core's sortMeals): a
  // repeat counts as created with its series.
  const [series] = await db
    .select({ createdAt: mealSeries.createdAt })
    .from(mealSeries)
    .where(eq(mealSeries.id, repeat.seriesId));
  const version = versionInForce(rule.versions, repeat.date)!;
  const [mealType] = await db
    .select({
      seedKey: mealTypes.seedKey,
      name: mealTypes.name,
      allowsLeftovers: mealTypes.allowsLeftovers,
      archived: sql<boolean>`${mealTypes.archivedAt} is not null`,
    })
    .from(mealTypes)
    .where(eq(mealTypes.id, rule.mealTypeId));
  const categories =
    version.slotCategoryIds.length === 0
      ? []
      : await db
          .select({
            id: foodCategories.id,
            seedKey: foodCategories.seedKey,
            name: foodCategories.name,
            archived: sql<boolean>`${foodCategories.archivedAt} is not null`,
          })
          .from(foodCategories)
          .where(inArray(foodCategories.id, version.slotCategoryIds));
  const id = repeatId(repeat.seriesId, repeat.date);
  const ticking = rule.versions.filter((one) => one.weekdays.length > 0).at(-1);
  return {
    id,
    createdAt: series!.createdAt,
    date: repeat.date,
    hour: version.hour,
    name: version.name,
    mealTypeId: rule.mealTypeId,
    status: "planned",
    untracked: version.untracked,
    repeats: ticking?.weekdays ?? null,
    series: { startedOn: rule.versions[0]!.startsOn, ended: rule.versions.at(-1)!.weekdays.length === 0 },
    mealType: mealType!,
    slots: version.slotCategoryIds.map((slotCategoryId, position) => {
      const { seedKey, name, archived } = categories.find((category) => category.id === slotCategoryId)!;
      return { id: repeatSlotId(id, position), slotCategoryId, slotCategory: { seedKey, name, archived }, content: "empty" };
    }),
  };
}

// A new Meal: Planned, and tracked unless `untracked` says otherwise.
// `slots`, the ones on the Meal form, are added in order by addMealSlot: added
// by hand, or copied empty from a Meal Template, which the Meal keeps no link
// to (data-model Q5). Each must already be checked by core's
// parseNewMealSlots. If one can't be added, nothing is written. `repeatOn`,
// checked by core's parseRepeatOn, starts a Meal Series from it; none is no
// repeat.
export async function createMeal(
  db: Db,
  fields: Omit<NewMealFields, "untracked"> & Partial<Pick<NewMealFields, "untracked">>,
  slots: readonly MealFormSlot[] = [],
  repeatOn: readonly Weekday[] = [],
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(meals).values(fields).returning({ id: meals.id });
    // One after another, so each goes after the one before.
    for (const slot of slots) await addMealSlot(tx, row!.id, slot);
    if (repeatOn.length > 0) await startMealSeries(tx, row!.id, repeatOn);
    return row!;
  });
}

// The Meal, if it can still change: core's canChangeMeal, checked in the
// write itself so a Meal Confirmed meanwhile is left alone.
const changeable = (id: string) => and(eq(meals.id, id), eq(meals.status, "planned"));

// Its Meal Type never changes. `slots`, Edit Meal's slot changes, must
// already be checked by core's parseMealSlotChanges; they are written with
// the rest, or not at all. `repeatOn`, checked by core's parseRepeatOn, is
// the days ticked as saved on `today`, the viewer's date: on a Meal in no
// Meal Series, any starts one from the Meal as saved; on a Meal of one, they
// change its days from this Meal on (changeRepeatOn). Left out, they stay as
// they are. For a Meal of a Meal Series, `scope` says whether its hour, name,
// Untracked and slots change on only it, or the series takes them from it as
// saved and it and every later Planned Meal of the series are rewritten to
// match (rewriteMealSeries), before its days change, so repeats added then
// copy them. False, changing nothing, if the Meal is gone, Confirmed or
// Skipped.
export async function updateMeal(
  db: Db,
  id: string,
  changes: MealChanges,
  slots?: MealSlotChanges,
  { repeatOn, scope = "this" }: { repeatOn?: { weekdays: readonly Weekday[]; today: string }; scope?: SeriesScope } = {},
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const meal = await holdSeriesMeal(tx, id);
    if (!meal) return false;
    id = meal.id;
    if (slots) await changeMealSlots(tx, id, await withStoredSlotIds(tx, meal, slots));
    if (meal.seriesId !== null && scope === "following") {
      await rewriteMealSeries(tx, { id, seriesId: meal.seriesId, date: meal.date }, changes);
    } else {
      await tx.update(meals).set(changes).where(eq(meals.id, id));
    }
    if (repeatOn && meal.seriesId !== null) {
      await changeRepeatOn(tx, { id, seriesId: meal.seriesId, date: meal.date }, repeatOn.weekdays, repeatOn.today);
    } else if (repeatOn && repeatOn.weekdays.length > 0) {
      await startMealSeries(tx, id, repeatOn.weekdays);
    }
    return true;
  });
}

// The slots removed, given their new Slot Categories, the ones added on the
// form written with their food, and all renumbered in `order`, where an
// added slot goes by its key (data-model T5). A slot added elsewhere since
// `order` was read goes after the others. The unique (meal, position) index
// is checked row by row, so every slot steps aside to a negative position
// first.
async function changeMealSlots(db: Db, mealId: string, { removed, order, slotCategories, added }: MealSlotChanges) {
  const ofMeal = (slotId: string) => and(eq(mealSlots.mealId, mealId), eq(mealSlots.id, slotId));
  if (removed.length > 0) {
    await db.delete(mealSlots).where(and(eq(mealSlots.mealId, mealId), inArray(mealSlots.id, removed)));
  }
  for (const { slotId, slotCategoryId } of slotCategories) {
    await db.update(mealSlots).set({ slotCategoryId }).where(ofMeal(slotId));
  }
  const written = new Map<string, string>();
  for (const { key, slot } of added) written.set(key, await insertSlotLast(db, mealId, slot));
  const placed = order.map((id) => written.get(id) ?? id);
  const left = await db
    .select({ id: mealSlots.id })
    .from(mealSlots)
    .where(eq(mealSlots.mealId, mealId))
    .orderBy(asc(mealSlots.position));
  const place = (id: string) => (placed.includes(id) ? placed.indexOf(id) : placed.length);
  // A stable sort, so slots added meanwhile keep their own order.
  const ids = left.map((slot) => slot.id).sort((a, b) => place(a) - place(b));
  for (const [index, slotId] of ids.entries()) {
    await db.update(mealSlots).set({ position: -1 - index }).where(ofMeal(slotId));
  }
  for (const [index, slotId] of ids.entries()) {
    await db.update(mealSlots).set({ position: index }).where(ofMeal(slotId));
  }
}

// Holds the Meal until the transaction ends, so changes to its slot
// positions (adding, removing, Edit Meal's Save) wait for each other.
async function lockMeal(db: Db, mealId: string): Promise<void> {
  await db.select({ id: meals.id }).from(meals).where(eq(meals.id, mealId)).for("update");
}

// The position after the highest one, or the first when there is none.
function nextPosition(last: { position: number | null } | undefined): number {
  return last?.position == null ? 0 : last.position + 1;
}

// Every food column of a slot cleared, as an empty slot has them.
const NO_FOOD = { recipeId: null, portions: null, productId: null, quantity: null };

// The fill must already be checked by core's parseMealSlotFill. It replaces
// whatever the slot held; `{ content: "empty" }` empties it. A calculated
// repeat's slot, by its made-up id, gets its row first (storedSlotId).
export async function fillMealSlot(db: Db, ref: string, fill: MealSlotFill): Promise<void> {
  await db.transaction(async (tx) => {
    const slotId = await storedSlotId(tx, ref);
    if (slotId === null) return;
    await tx
      .update(mealSlots)
      .set({ ...NO_FOOD, ...fill })
      .where(eq(mealSlots.id, slotId));
  });
}

// A slot after the Meal's others. It must already be checked by core's
// parseNewMealSlot, or parseNewMealSlots on the Meal form. On a Meal of a
// Meal Series it goes on that Meal only (spec "Meal Series"). A calculated
// repeat, by its made-up id, gets its row first (storedMealId); nothing if
// its day has neither a row nor a calculated repeat.
export async function addMealSlot(db: Db, mealId: string, slot: MealFormSlot): Promise<void> {
  await db.transaction(async (tx) => {
    const id = await storedMealId(tx, mealId);
    if (id === null) return;
    await lockMeal(tx, id);
    await insertSlotLast(tx, id, slot);
  });
}

// A slot written after the Meal's others, with its food; its id. Run inside
// a transaction holding the Meal.
async function insertSlotLast(db: Db, mealId: string, { slotCategoryId, fill }: MealFormSlot): Promise<string> {
  const [last] = await db
    .select({ position: max(mealSlots.position) })
    .from(mealSlots)
    .where(eq(mealSlots.mealId, mealId));
  const [slot] = await db
    .insert(mealSlots)
    .values({ mealId, slotCategoryId, position: nextPosition(last), ...NO_FOOD, ...fill })
    .returning({ id: mealSlots.id });
  return slot!.id;
}

// Before a Meal is changed or deleted: holds its Meal Series, then the Meal,
// so a save and a delete in one series wait in turn instead of on each
// other, and its Confirmation, another save, or a slot added or removed
// elsewhere waits. A calculated repeat's row is written first
// (storedMealId). The Meal as it is, or null if it is gone, Confirmed or
// Skipped.
async function holdSeriesMeal(
  db: Db,
  id: string,
): Promise<{ id: string; seriesId: string | null; date: string } | null> {
  const mealId = await storedMealId(db, id);
  if (mealId === null) return null;
  const [found] = await db.select({ seriesId: meals.seriesId }).from(meals).where(eq(meals.id, mealId));
  if (found?.seriesId) await lockMealSeries(db, found.seriesId);
  const [meal] = await db
    .select({ id: meals.id, seriesId: meals.seriesId, date: meals.date })
    .from(meals)
    .where(changeable(mealId))
    .for("update");
  return meal ?? null;
}

// Edit Meal's slot changes with each slot of the Meal's calculated repeat,
// by its made-up id (core's repeatSlotId), given as the slot of the Meal's
// row at that position. One the row has no slot at, or of another repeat, is
// left out. Every other id stays as it is.
async function withStoredSlotIds(
  db: Db,
  meal: { id: string; seriesId: string | null; date: string },
  changes: MealSlotChanges,
): Promise<MealSlotChanges> {
  const ids = [...changes.removed, ...changes.order, ...changes.slotCategories.map((one) => one.slotId)];
  if (!ids.some((id) => parseRepeatSlotId(id) !== null)) return changes;
  const rows = await db
    .select({ id: mealSlots.id, position: mealSlots.position })
    .from(mealSlots)
    .where(eq(mealSlots.mealId, meal.id));
  const stored = (id: string): string[] => {
    const slot = parseRepeatSlotId(id);
    if (!slot) return [id];
    if (slot.seriesId !== meal.seriesId || slot.date !== meal.date) return [];
    const row = rows.find((one) => one.position === slot.position);
    return row ? [row.id] : [];
  };
  return {
    ...changes,
    removed: changes.removed.flatMap(stored),
    order: changes.order.flatMap(stored),
    slotCategories: changes.slotCategories.flatMap(({ slotId, slotCategoryId }) =>
      stored(slotId).map((id) => ({ slotId: id, slotCategoryId })),
    ),
  };
}

// The slots after it move up one, keeping their order (data-model T5). One at
// a time, first to last, as each takes the position just freed: the unique
// (meal, position) index is checked row by row. Nothing if the slot is gone.
// A calculated repeat's slot, by its made-up id, gets its row first
// (storedSlotId).
export async function removeMealSlot(db: Db, ref: string): Promise<void> {
  await db.transaction(async (tx) => {
    const slotId = await storedSlotId(tx, ref);
    if (slotId === null) return;
    const [slot] = await tx.select({ mealId: mealSlots.mealId }).from(mealSlots).where(eq(mealSlots.id, slotId));
    if (!slot) return;
    await lockMeal(tx, slot.mealId);
    const [removed] = await tx
      .delete(mealSlots)
      .where(eq(mealSlots.id, slotId))
      .returning({ mealId: mealSlots.mealId, position: mealSlots.position });
    if (!removed) return;
    const after = await tx
      .select({ id: mealSlots.id, position: mealSlots.position })
      .from(mealSlots)
      .where(and(eq(mealSlots.mealId, removed.mealId), gt(mealSlots.position, removed.position)))
      .orderBy(asc(mealSlots.position));
    for (const slot of after) {
      await tx.update(mealSlots).set({ position: slot.position - 1 }).where(eq(mealSlots.id, slot.id));
    }
  });
}

// The Slot Category must already be checked by core's parseMealSlotCategory.
// What the slot holds stays, even food that does not carry the new one: only
// what fills it from now on must. On a Meal of a Meal Series only that slot
// changes (spec "Meal Series"). A calculated repeat's slot, by its made-up
// id, gets its row first (storedSlotId).
export async function setMealSlotCategory(db: Db, ref: string, slotCategoryId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const slotId = await storedSlotId(tx, ref);
    if (slotId === null) return;
    await tx.update(mealSlots).set({ slotCategoryId }).where(eq(mealSlots.id, slotId));
  });
}

// What checking a change to a slot needs: its Slot Category, its Meal's
// status and day, and whether its Meal Type allows Leftovers. Undefined if
// the slot is gone. A calculated repeat's slot, by its made-up id, is read
// from its row if it has one (storedSlotId), else as the repeat is
// calculated (getMeal), writing nothing.
export async function getMealSlotContext(
  db: Db,
  slotId: string,
): Promise<
  { slotCategoryId: string; allowsLeftovers: boolean; meal: Pick<Meal, "status" | "date"> } | undefined
> {
  const ref = parseRepeatSlotId(slotId);
  if (ref) {
    const stored = await storedSlotIfAny(db, ref);
    if (stored === null) return undefined;
    if (stored !== undefined) return getMealSlotContext(db, stored);
    const meal = await getMeal(db, repeatId(ref.seriesId, ref.date));
    // A calculated repeat's slots are its version's, in order.
    const slot = meal?.slots[ref.position];
    if (!meal || !slot) return undefined;
    return {
      slotCategoryId: slot.slotCategoryId,
      allowsLeftovers: meal.mealType.allowsLeftovers,
      meal: { status: meal.status, date: meal.date },
    };
  }
  const [row] = await db
    .select({
      slotCategoryId: mealSlots.slotCategoryId,
      allowsLeftovers: mealTypes.allowsLeftovers,
      meal: { status: meals.status, date: meals.date },
    })
    .from(mealSlots)
    .innerJoin(meals, eq(mealSlots.mealId, meals.id))
    .innerJoin(mealTypes, eq(meals.mealTypeId, mealTypes.id))
    .where(eq(mealSlots.id, slotId));
  return row;
}

// A Recipe a slot's picker can offer, with its final Food Categories.
export interface SlotRecipe {
  id: string;
  name: string;
  portions: number;
  categoryIds: string[];
}

// A Product a slot's picker can offer, with its Food Categories.
export interface SlotProduct {
  id: string;
  name: string;
  defaultUnit: DefaultUnit;
  categoryIds: string[];
}

// Every non-Archived Recipe and Product, with the non-Archived Food
// Categories a slot's picker matches against its Slot Category.
export async function listFoodsForSlots(db: Db): Promise<{ recipes: SlotRecipe[]; products: SlotProduct[] }> {
  const [activeRecipes, activeProducts] = await Promise.all([listActiveRecipes(db), listActiveProducts(db)]);
  const categoryIds = await finalCategoryIdsByRecipe(db, activeRecipes.map((recipe) => recipe.id));
  return {
    recipes: activeRecipes.map(({ id, name, portions }) => ({ id, name, portions, categoryIds: categoryIds.get(id)! })),
    products: activeProducts.map(({ id, name, defaultUnit, categoryIds }) => ({ id, name, defaultUnit, categoryIds })),
  };
}

// A hard delete; its own slots cascade. Nothing if the Meal is Confirmed or
// Skipped: it must be Reopened first. A Reopened Meal's Stock Movements stay
// in the Products' history, no longer linked to it. For a Meal of a Meal
// Series, `scope` says whether only it goes, leaving a gap that is never
// recreated (a deleted mark on its day), or it and every later Planned Meal
// of the series, which ends it. A calculated repeat, by its made-up id, goes
// the same way, with no row written for it. The series goes once no Meal
// belongs to it and it has no calculated repeat left.
export async function deleteMeal(db: Db, id: string, scope: SeriesScope = "this"): Promise<void> {
  await db.transaction(async (tx) => {
    const repeat = parseRepeatId(id);
    if (repeat) {
      const stored = await seriesMealOn(tx, repeat);
      if (stored === undefined) return deleteCalculatedRepeat(tx, repeat, scope);
      id = stored;
    }
    const meal = await holdSeriesMeal(tx, id);
    if (!meal) return;
    if (meal.seriesId !== null && scope === "following") {
      await endMealSeries(tx, { seriesId: meal.seriesId, date: meal.date });
    } else {
      await tx.delete(meals).where(eq(meals.id, id));
      if (meal.seriesId !== null) await markRepeatDeleted(tx, meal.seriesId, meal.date);
    }
    if (meal.seriesId !== null) await removeEmptyMealSeries(tx, meal.seriesId);
  });
}
