"use server";

import { refresh } from "next/cache";
import { sortCategories } from "@/core/food-categories";
import {
  canChangeMeal,
  parseMealChanges,
  parseMealSlotCategory,
  parseMealSlotChanges,
  parseMealSlotFill,
  parseNewMeal,
  parseNewMealSlot,
  parseNewMealSlots,
  newMealSlotPickable,
  pickableForSlot,
  type MealFieldError,
  type MealSlotCategoryError,
  type MealSlotChangeError,
  type MealSlotChangesInput,
  type MealSlotFillError,
  type NewMealInput,
  type NewMealSlotError,
  type NewMealSlotInput,
  type NewMealSlotPickable,
  type NewMealSlotRowError,
  type NewMealSlotsResult,
} from "@/core/meals";
import { parseRepeatOn, type RepeatOnResult, type SeriesScope } from "@/core/meal-series";
import { plannerRange } from "@/core/planner";
import { AMOUNT_COLUMN, INTEGER_MAX, maxForColumn } from "@/core/amounts";
import {
  requireBoolean,
  requireDate,
  requireList,
  requireMealId,
  requireNumber,
  requireOneOf,
  requireRecord,
  requireSlotId,
  requireText,
  requireUuid,
  requireUuidOrBlank,
} from "@/core/request";
import { fillEmptySlots, type SlotFill } from "@/core/suggestions";
import { getDb, type Db } from "@/db";
import {
  confirmMeal,
  confirmMealsAsPlanned,
  reopenMeal,
  skipMeal,
  type ConfirmMealResult,
  type RefusedMeal,
} from "@/db/confirmation";
import { listActiveCategories } from "@/db/food-categories";
import { createDueRepeats } from "@/db/meal-series";
import { listMealTemplates, listPickableMealTypes, listPickableSlotCategories } from "@/db/meal-templates";
import {
  addMealSlot,
  createMeal,
  deleteMeal,
  fillMealSlot,
  getMeal,
  getMealSlotContext,
  listFoodsForSlots,
  removeMealSlot,
  setMealSlotCategory,
  updateMeal,
} from "@/db/meals";
import { fillEmptyMealSlots, loadSuggestionContext, undoFill } from "@/db/suggestions";
import { foodCategoryLabel } from "@/strings";

// "Repeat on" as a Meal form sends it: each ticked weekday's number.
type RepeatOnValues = { repeatOn: string[] };

// `values` refills the form after a rejected submit, which React resets. The
// slots are the ones added on the form, before the Meal exists.
export type NewMealFormValues = Omit<NewMealInput, "date"> & { slots: NewMealSlotInput[] } & RepeatOnValues;
export type NewMealFormState = { errors: MealFieldError[]; slotErrors: NewMealSlotRowError[]; values: NewMealFormValues };
export type MealChangesFormValues = Pick<NewMealInput, "hour" | "name" | "untracked"> & RepeatOnValues;
// `slotErrors` are the slots whose new Slot Category was refused.
export type MealChangesFormState = {
  errors: MealFieldError[];
  slotErrors: MealSlotChangeError[];
  values: MealChangesFormValues;
};
// "notChangeable": the Meal was Confirmed or Skipped since the planner was
// loaded.
export type MealSlotCategoryFormState = { error: MealSlotCategoryError | "notChangeable" | null };
export type MealSlotFillFormState = { error: MealSlotFillError | MealSlotCategoryError | "notChangeable" | null };
export type NewMealSlotFormState = { error: NewMealSlotError | "notChangeable" | null };
export type ConfirmMealError = Exclude<ConfirmMealResult, { ok: true }>;
export type { RefusedMeal };
// The Meal is gone, already Confirmed or Skipped, or after the viewer's date.
export type SkipMealError = { error: "notSkippable" };

// The slots added on a Meal form before the Meal exists, in the order shown.
// Each sends its food, amount and Slot Category under the same three names.
function newSlotInputs(formData: FormData): NewMealSlotInput[] {
  const all = (name: string) => requireList(formData.getAll(name), requireText);
  const [amounts, categories] = [all("slotAmount"), requireList(formData.getAll("slotCategoryId"), requireUuidOrBlank)];
  return all("slotFood").map((food, index) => ({
    food,
    amount: amounts[index] ?? "",
    slotCategoryId: categories[index] ?? "",
  }));
}

// What a slot added by hand can be filled with: every non-Archived Recipe and
// Product, each with the Slot Categories it can give the slot, in the order
// the planner's chooser lists them.
async function newSlotPickable(db: Db): Promise<NewMealSlotPickable> {
  const [{ recipes, products }, active] = await Promise.all([listFoodsForSlots(db), listActiveCategories(db)]);
  return newMealSlotPickable(recipes, products, sortCategories(active, foodCategoryLabel));
}

// What a new Meal can have, by id: the non-Archived Meal Types and, for its
// empty slots, Food Categories, plus the Archived ones a Meal Template still
// uses, since a Meal copied from it keeps them (data-model Q5).
async function newMealPickable(db: Db) {
  const templateIds = (await listMealTemplates(db)).map((template) => template.id);
  const [mealTypes, categories] = await Promise.all([
    listPickableMealTypes(db, templateIds),
    listPickableSlotCategories(db, templateIds),
  ]);
  const ids = (items: { id: string }[]) => new Set(items.map((item) => item.id));
  return { mealTypes: ids(mealTypes), emptySlotCategories: ids(categories) };
}

// The slots on the Meal form: each added by hand checked as one added on the
// planner is, and each copied empty from a Meal Template checked against
// `emptySlotCategories`.
async function parseFormSlots(
  db: Db,
  inputs: NewMealSlotInput[],
  emptySlotCategories: ReadonlySet<string>,
): Promise<NewMealSlotsResult> {
  if (inputs.length === 0) return { ok: true, slots: [] };
  return parseNewMealSlots(inputs, await newSlotPickable(db), emptySlotCategories);
}

// Runs `write`, which writes the Meal and the slots added on the form. A
// Recipe or Product deleted after they were checked makes it fail, writing
// nothing; checking them again then says which slot it was. Any other
// failure is thrown on.
async function writeWithSlots<T>(
  db: Db,
  inputs: NewMealSlotInput[],
  write: () => Promise<T>,
): Promise<{ ok: true; written: T } | { ok: false; errors: NewMealSlotRowError[] }> {
  try {
    return { ok: true, written: await write() };
  } catch (error) {
    const again = await parseFormSlots(db, inputs, (await newMealPickable(db)).emptySlotCategories);
    if (again.ok) throw error;
    return { ok: false, errors: again.errors };
  }
}

// A Meal form also sends the viewer's date as they submitted, which "Repeat
// on" is checked against: only a Meal dated today or later can repeat.
function submittedToday(formData: FormData): string {
  return requireDate(formData.get("today"));
}

// A Meal form's text field; blank when not sent.
function formText(formData: FormData, name: string): string {
  return requireText(formData.get(name));
}

// `date` is the planner day the form was opened on. The form is New Meal from
// scratch or from a Meal Template, which only fills it in. The Meal, the
// slots on the form and, if "Repeat on" has days ticked, its Meal Series are
// written together, or not at all; the series' repeats due now follow.
export async function createMealAction(
  date: string,
  _state: NewMealFormState,
  formData: FormData,
): Promise<NewMealFormState> {
  // One that is not a day gets the form's error; anything but text is crafted.
  requireText(date);
  const values = {
    mealTypeId: requireUuidOrBlank(formText(formData, "mealTypeId")),
    hour: formText(formData, "hour"),
    name: formText(formData, "name"),
    untracked: formData.get("untracked") === "on",
    slots: newSlotInputs(formData),
    repeatOn: requireList(formData.getAll("repeatOn"), requireText),
  };
  const today = submittedToday(formData);
  const db = getDb();
  const pickable = await newMealPickable(db);
  const parsed = parseNewMeal({ date, ...values }, pickable.mealTypes);
  const repeatOn = parseRepeatOn(values.repeatOn, date, today);
  const slots = await parseFormSlots(db, values.slots, pickable.emptySlotCategories);
  if (!parsed.ok || !repeatOn.ok || !slots.ok) {
    const errors = [...(parsed.ok ? [] : parsed.errors), ...(repeatOn.ok ? [] : [repeatOn.error])];
    return { errors, slotErrors: slots.ok ? [] : slots.errors, values };
  }
  const written = await writeWithSlots(db, values.slots, () =>
    createMeal(db, parsed.fields, slots.slots, repeatOn.weekdays),
  );
  if (!written.ok) return { errors: [], slotErrors: written.errors, values };
  if (repeatOn.weekdays.length > 0) await createDueRepeats(db, today);
  refresh();
  return {
    errors: [],
    slotErrors: [],
    values: { mealTypeId: "", hour: "", name: "", untracked: false, slots: [], repeatOn: [] },
  };
}

// "Repeat on" left alone: no days to start a Meal Series with.
const NO_REPEAT = { ok: true, weekdays: [] } as const satisfies RepeatOnResult;

// The ids of the non-Archived Food Categories: what a slot can be changed to.
async function activeCategoryIds(db: Db): Promise<Set<string>> {
  return new Set((await listActiveCategories(db)).map((category) => category.id));
}

// Edit Meal's slots, when they were changed on the form: each slot kept or
// added, in the order shown, each removed, each given a new Slot Category,
// with it under the same index, and each added, with its food, amount and
// Slot Category under the same index as its key.
function slotChangesInput(formData: FormData): MealSlotChangesInput | null {
  if (!formData.has("slotOrder") && !formData.has("removedSlotId")) return null;
  const all = (name: string) => requireList(formData.getAll(name), requireText);
  // A calculated repeat's slots have made-up ids (core's repeatSlotId).
  const ids = (name: string) => requireList(formData.getAll(name), requireSlotId);
  const categories = requireList(formData.getAll("changedSlotCategoryId"), requireUuidOrBlank);
  const added = {
    food: all("addedSlotFood"),
    amount: all("addedSlotAmount"),
    slotCategoryId: requireList(formData.getAll("addedSlotCategoryId"), requireUuidOrBlank),
  };
  return {
    order: all("slotOrder"),
    removed: ids("removedSlotId"),
    slotCategories: ids("changedSlotId").map((slotId, index) => ({ slotId, slotCategoryId: categories[index] ?? "" })),
    added: all("addedSlotKey").map((key, index) => ({
      key,
      food: added.food[index] ?? "",
      amount: added.amount[index] ?? "",
      slotCategoryId: added.slotCategoryId[index] ?? "",
    })),
  };
}

// Hour, name, Untracked, the slot changes kept on the form and "Repeat on"
// are written together, or not at all; the series' repeats due now follow.
// On a Meal in no Meal Series, days ticked start one. On a Meal of one,
// they change its days from this Meal on, without asking, unless the Meal is
// before the viewer's date or the series ended, when they stay as they are;
// its hour, name, Untracked and slots change on it alone, or on it and all
// following when "seriesScope" says so. Nothing changes if the Meal was
// Confirmed or Skipped, or deleted; the refresh shows the planner it was.
// A calculated repeat, by its made-up id, gets its row as it is saved.
export async function editMealAction(
  id: string,
  _state: MealChangesFormState,
  formData: FormData,
): Promise<MealChangesFormState> {
  requireMealId(id);
  const today = submittedToday(formData);
  const input = slotChangesInput(formData);
  const sent = {
    hour: formText(formData, "hour"),
    name: formText(formData, "name"),
    untracked: formData.get("untracked") === "on",
    repeatOn: requireList(formData.getAll("repeatOn"), requireText),
  };
  const scope = seriesScope(formData);
  const db = getDb();
  const meal = await getMeal(db, id);
  if (!meal) {
    refresh();
    return { errors: [], slotErrors: [], values: sent };
  }
  if (!canChangeMeal(meal)) {
    refresh();
    const repeatOn = (meal.repeats ?? []).map(String);
    return {
      errors: [],
      slotErrors: [],
      values: { hour: meal.hour, name: meal.name ?? "", untracked: meal.untracked, repeatOn },
    };
  }
  // Its days show disabled then, so the form sends none.
  const keepsDays = meal.repeats !== null && (meal.date < today || meal.series?.ended === true);
  const values = { ...sent, repeatOn: keepsDays ? meal.repeats!.map(String) : sent.repeatOn };
  const parsed = parseMealChanges(values);
  const repeatOn = keepsDays ? NO_REPEAT : parseRepeatOn(values.repeatOn, meal.date, today);
  const slots = input
    ? parseMealSlotChanges(
        input,
        meal.slots,
        await activeCategoryIds(db),
        input.added?.length ? await newSlotPickable(db) : undefined,
      )
    : null;
  if (!parsed.ok || !repeatOn.ok || (slots && !slots.ok)) {
    const errors = [...(parsed.ok ? [] : parsed.errors), ...(repeatOn.ok ? [] : [repeatOn.error])];
    return { errors, slotErrors: slots && !slots.ok ? slots.errors : [], values };
  }
  const saved = await updateMeal(db, id, parsed.changes, slots?.changes, {
    repeatOn: keepsDays ? undefined : { weekdays: repeatOn.weekdays, today },
    scope,
  });
  if (saved && repeatOn.weekdays.length > 0) await createDueRepeats(db, today);
  refresh();
  return { errors: [], slotErrors: [], values };
}

// Which Meals of its Meal Series a change on a Meal applies to, as the
// question on the form answered it: only "following" changes the later ones.
function seriesScope(formData: FormData): SeriesScope {
  return requireText(formData.get("seriesScope")) === "following" ? "following" : "this";
}

// A slot can only be changed to a Food Category that is not Archived. Every
// slot action changes only the slots of a Planned or Unconfirmed Meal, and
// on a Meal of a Meal Series only that Meal's (spec "Meal Series"). The slot
// actions take a calculated repeat's slot by its made-up id (core's
// repeatSlotId), and Add slot the repeat's own made-up id; each writes the
// repeat's row first.
export async function setMealSlotCategoryAction(
  slotId: string,
  _state: MealSlotCategoryFormState,
  formData: FormData,
): Promise<MealSlotCategoryFormState> {
  requireSlotId(slotId);
  const slotCategoryId = requireUuidOrBlank(requireText(formData.get("slotCategoryId")));
  const db = getDb();
  const slot = await getMealSlotContext(db, slotId);
  if (!slot) return slotGone();
  if (!canChangeMeal(slot.meal)) return { error: "notChangeable" };
  const parsed = parseMealSlotCategory(slotCategoryId, await activeCategoryIds(db));
  if (!parsed.ok) return { error: parsed.error };
  await setMealSlotCategory(db, slotId, parsed.slotCategoryId);
  refresh();
  return { error: null };
}

// A slot can only be filled with what its picker offers: a non-Archived
// Recipe or Product carrying its Slot Category, or Leftovers if its Meal Type
// allows them. On Edit Meal, `slotCategoryId` is the one picked on the form,
// not saved yet, which must not be Archived; the fill is checked against it
// but only the food is written.
export async function fillMealSlotAction(
  slotId: string,
  _state: MealSlotFillFormState,
  formData: FormData,
): Promise<MealSlotFillFormState> {
  requireSlotId(slotId);
  const formCategory = formData.has("slotCategoryId")
    ? requireUuidOrBlank(requireText(formData.get("slotCategoryId")))
    : null;
  const fill = { food: requireText(formData.get("food")), amount: requireText(formData.get("amount")) };
  const db = getDb();
  const slot = await getMealSlotContext(db, slotId);
  if (!slot) return slotGone();
  if (!canChangeMeal(slot.meal)) return { error: "notChangeable" };
  let slotCategoryId = slot.slotCategoryId;
  if (formCategory !== null && String(formCategory) !== slotCategoryId) {
    const parsed = parseMealSlotCategory(String(formCategory), await activeCategoryIds(db));
    if (!parsed.ok) return { error: parsed.error };
    slotCategoryId = parsed.slotCategoryId;
  }
  const { recipes, products } = await listFoodsForSlots(db);
  const ids = (foods: { id: string }[]) => new Set(foods.map((food) => food.id));
  const parsed = parseMealSlotFill(
    fill,
    {
      recipeIds: ids(pickableForSlot(recipes, slotCategoryId)),
      productIds: ids(pickableForSlot(products, slotCategoryId)),
      allowsLeftovers: slot.allowsLeftovers,
    },
  );
  if (!parsed.ok) return { error: parsed.error };
  await fillMealSlot(db, slotId, parsed.fill);
  refresh();
  return { error: null };
}

// What "Fill empty slots" or "Use all N Suggestions" did: the slots filled,
// with what went in each, and how many were left empty because their
// Suggestion is a Product never in a Meal Slot, so it has no quantity yet.
export type FillOutcome = { filled: SlotFill[]; noQuantity: number };

// Each of `slotIds` that is still empty, in a Planned or Unconfirmed Meal,
// gets its Suggestion, worked out again from what is stored now, each fill
// counted by the slots after it (spec "Suggestions"). `today` is the viewer's
// date when they asked. A slot filled meanwhile keeps what it holds. A
// calculated repeat's slots, by their made-up ids, get one row per repeat;
// the fills come back by the stored slots' ids, which Undo takes.
export async function fillEmptySlotsAction(slotIds: string[], today: string): Promise<FillOutcome> {
  requireList(slotIds, requireSlotId);
  requireDate(today);
  const db = getDb();
  const { from, to } = plannerRange(today);
  const context = await loadSuggestionContext(db, from, to);
  const { fills, noQuantity } = fillEmptySlots({ ...context, slotIds, today });
  const filled = await fillEmptyMealSlots(db, fills);
  refresh();
  return { filled, noQuantity: noQuantity.length };
}

// Undo of "Fill empty slots": each slot it filled is emptied again, unless it
// was changed since or its Meal was Confirmed or Skipped.
export async function undoFillAction(filled: SlotFill[]): Promise<void> {
  await undoFill(getDb(), requireList(filled, requireSlotFill));
  refresh();
}

// A slot added by hand is filled with a non-Archived Recipe or Product and
// takes one of its Roles, else Kinds, as its Slot Category. Blank takes the
// first in the order the planner's chooser lists them, which it pre-selects.
export async function addMealSlotAction(
  mealId: string,
  _state: NewMealSlotFormState,
  formData: FormData,
): Promise<NewMealSlotFormState> {
  requireMealId(mealId);
  const input = {
    food: requireText(formData.get("food")),
    amount: requireText(formData.get("amount")),
    slotCategoryId: requireUuidOrBlank(requireText(formData.get("slotCategoryId"))),
  };
  const db = getDb();
  const meal = await getMeal(db, mealId);
  if (!meal) return slotGone();
  if (!canChangeMeal(meal)) return { error: "notChangeable" };
  const parsed = parseNewMealSlot(input, await newSlotPickable(db));
  if (!parsed.ok) return { error: parsed.error };
  await addMealSlot(db, mealId, parsed.slot);
  refresh();
  return { error: null };
}

// The slots after it move up, keeping their order. Nothing changes if the
// Meal was Confirmed or Skipped; the refresh shows the planner it was.
export async function removeMealSlotAction(slotId: string): Promise<void> {
  requireSlotId(slotId);
  const db = getDb();
  const slot = await getMealSlotContext(db, slotId);
  if (slot && canChangeMeal(slot.meal)) await removeMealSlot(db, slotId);
  refresh();
}

// Nothing changes if the Meal was Confirmed or Skipped; the refresh shows the
// planner it was.
export async function emptyMealSlotAction(slotId: string): Promise<void> {
  requireSlotId(slotId);
  const db = getDb();
  const slot = await getMealSlotContext(db, slotId);
  if (slot && canChangeMeal(slot.meal)) await fillMealSlot(db, slotId, { content: "empty" });
  refresh();
}

// Creates the Meal Series repeats due on `today`, the viewer's date (spec
// "Meal Series"). Every screen that shows or uses Meals asks first. It
// refreshes only when it created some, so asking again changes nothing.
export async function createDueRepeatsAction(today: string): Promise<void> {
  requireDate(today);
  if ((await createDueRepeats(getDb(), today)) > 0) refresh();
}

// `today` is the viewer's date when they submitted. Null once Confirmed;
// otherwise why it was refused, with nothing written. A calculated repeat,
// by its made-up id, gets its row first.
export async function confirmMealAction(
  id: string,
  untracked: boolean,
  today: string,
): Promise<ConfirmMealError | null> {
  const result = await confirmMeal(getDb(), requireMealId(id), {
    untracked: requireBoolean(untracked),
    today: requireDate(today),
  });
  if (!result.ok) return result;
  refresh();
  return null;
}

// "Confirm all as planned" on the Meals the viewer was shown, each on its own.
// `today` is the viewer's date when they submitted. The ones refused, with
// why, and nothing written for them.
export async function confirmMealsAsPlannedAction(
  ids: string[],
  today: string,
): Promise<RefusedMeal[]> {
  const refused = await confirmMealsAsPlanned(getDb(), requireList(ids, requireMealId), requireDate(today));
  refresh();
  return refused;
}

// `today` is the viewer's date when they submitted. Null once Skipped;
// otherwise why it was refused, with nothing written. A calculated repeat,
// by its made-up id, gets its row first.
export async function skipMealAction(id: string, today: string): Promise<SkipMealError | null> {
  if (!(await skipMeal(getDb(), requireMealId(id), requireDate(today)))) return { error: "notSkippable" };
  refresh();
  return null;
}

// Nothing changes if the Meal is no longer Confirmed or Skipped; the refresh
// shows the planner it is not. Returns the Product adding back would take
// past what Stock holds, when nothing changed; else null.
export async function reopenMealAction(id: string): Promise<{ stockTooLarge: string } | null> {
  const result = await reopenMeal(getDb(), requireUuid(id));
  if (!result.ok && result.error === "stockTooLarge") return { stockTooLarge: result.product };
  refresh();
  return null;
}

// `scope` only matters for a Meal of a Meal Series. A calculated repeat, by
// its made-up id, gets no row: "only this one" marks its day deleted.
export async function removeMealAction(id: string, scope: SeriesScope = "this"): Promise<void> {
  await deleteMeal(getDb(), requireMealId(id), requireOneOf(scope, ["this", "following"] as const));
  refresh();
}

// A slot or Meal deleted meanwhile changes nothing; the refresh shows it gone.
function slotGone(): { error: null } {
  refresh();
  return { error: null };
}

// A fill "Fill empty slots" made, sent back by Undo: a Recipe with whole
// Portions or a Product with a quantity, each as their columns hold them.
function requireSlotFill(value: unknown): SlotFill {
  const { slotId, fill } = requireRecord(value);
  const food = requireRecord(fill);
  const content = requireOneOf(food.content, ["recipe", "product"] as const);
  return {
    slotId: requireUuid(slotId),
    fill:
      content === "recipe"
        ? { content, recipeId: requireUuid(food.recipeId), portions: requireNumber(food.portions, { max: INTEGER_MAX, whole: true }) }
        : { content, productId: requireUuid(food.productId), quantity: requireNumber(food.quantity, { max: maxForColumn(AMOUNT_COLUMN) }) },
  };
}
