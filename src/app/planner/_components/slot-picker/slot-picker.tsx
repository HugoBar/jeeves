"use client";

import Link from "next/link";
import { useActionState, useId, useState, useTransition, type ReactNode } from "react";
import { parseMealSlotFill, pickableForSlot, slotFoodValue } from "@/core/meals";
import type { DefaultUnit } from "@/core/units";
import { formatMealDate, t } from "@/strings";
import { FORM_LEVEL, MEAL_SLOT_ERROR_FIELDS } from "../../../_helpers/field-errors";
import { FoodCategoryPill } from "../../../_components/food-category-pill/food-category-pill";
import { useFieldErrors, type LiveErrors } from "../../../_components/form-error/form-error";
import { RemoveButton } from "../../../_components/remove-button/remove-button";
import { Sheet } from "../../../_components/sheet/sheet";
import { StepIcon, stepPortions } from "../../../_components/stepper/stepper";
import {
  emptyMealSlotAction,
  fillMealSlotAction,
  removeMealSlotAction,
  setMealSlotCategoryAction,
} from "../../actions";
import type { PlannerMeal, PlannerMealSlot, SlotCategoryOption, SlotFoods, SlotPickers } from "../meal-card/meal-card";
import { placeIn, PortionsShortfall, type PortionsPlace } from "../portions-shortfall/portions-shortfall";
import { usePlannerSuggestions } from "../suggestions/suggestions";
import styles from "./slot-picker.module.css";
import slotStyles from "../slot-row/slot-row.module.css";

// What the slot picker shows: the food to pick from, how much of the picked
// Recipe or Product, or Change Slot Category. Change Slot Category opened
// from the food goes back to it on Cancel; opened on its own, Cancel closes
// the picker. Saving it goes on to the food for the new Slot Category.
export type SlotPickerScreen =
  | { kind: "pick" }
  | { kind: "amount"; content: "recipe" | "product"; id: string }
  | { kind: "category"; fromPick: boolean };

// Where the picker opens for a slot: on its food, or on Change Slot Category
// when its Slot Category is Archived, as no food can be picked for it.
export function startScreen(slot: PlannerMealSlot): SlotPickerScreen {
  return slot.slotCategoryArchived ? { kind: "category", fromPick: false } : { kind: "pick" };
}

// The picker's line above its title and its title, for its screen.
export function slotPickerHeading(meal: PlannerMeal, slot: PlannerMealSlot, screen: SlotPickerScreen) {
  const eyebrow = t("planner.picker.eyebrow", {
    meal: meal.name ?? meal.mealTypeLabel,
    day: formatMealDate(meal.date),
    hour: meal.hour,
  });
  return { eyebrow, title: slotPickerTitle(slot, screen) };
}

// "Pick for Main Dish", "How many Portions?", "How much?" or "Change Slot
// Category".
function slotPickerTitle(slot: PlannerMealSlot, screen: SlotPickerScreen): string {
  if (screen.kind === "category") return t("planner.picker.categoryTitle");
  if (screen.kind === "amount") {
    return t(screen.content === "recipe" ? "planner.picker.portionsTitle" : "planner.picker.quantityTitle");
  }
  return t("planner.picker.title", { category: slot.slotCategoryLabel });
}

// The slot picker on a Meal card: a sheet on phone and a dialog on desktop.
export function SlotPickerSheet({
  meal,
  slot,
  pickers,
  start,
  onClose,
}: {
  meal: PlannerMeal;
  slot: PlannerMealSlot;
  pickers: SlotPickers;
  // Where it opens; startScreen(slot) unless given.
  start?: SlotPickerScreen;
  onClose: () => void;
}) {
  const [screen, setScreen] = useState(() => start ?? startScreen(slot));
  return (
    <SlotPickerSheetView meal={meal} slot={slot} pickers={pickers} screen={screen} onScreen={setScreen} onClose={onClose} />
  );
}

export function SlotPickerSheetView({
  meal,
  slot,
  pickers,
  screen,
  onScreen,
  onClose,
}: {
  meal: PlannerMeal;
  slot: PlannerMealSlot;
  pickers: SlotPickers;
  screen: SlotPickerScreen;
  onScreen: (screen: SlotPickerScreen) => void;
  onClose: () => void;
}) {
  return (
    <Sheet {...slotPickerHeading(meal, slot, screen)} className={styles.slotPickerSheet} onClose={onClose}>
      <SlotPickerBody meal={meal} slot={slot} pickers={pickers} screen={screen} onScreen={onScreen} onDone={onClose} />
    </Sheet>
  );
}

// On Edit Meal, where Change Slot Category and Remove Slot are kept on the
// form until Save, rather than written straight away.
export interface SlotPickerKeptUntilSave {
  setSlotCategory: (slotCategoryId: string) => void;
  remove: () => void;
}

// What the slot picker shows under its heading, in a sheet or in the Meal
// panel. `onDone` closes it. With `keptUntilSave`, on Edit Meal, `slot` is as
// changed on the form, and its food is checked against that Slot Category.
// `slotsBefore` are the slots ahead of it, which take Stock first: the
// Meal's saved ones unless given, as Edit Meal shows them.
export function SlotPickerBody({
  meal,
  slot,
  pickers,
  screen,
  onScreen,
  onDone,
  keptUntilSave,
  slotsBefore = meal.slots.slice(0, Math.max(0, meal.slots.findIndex((found) => found.id === slot.id))),
}: {
  meal: PlannerMeal;
  slot: PlannerMealSlot;
  pickers: SlotPickers;
  screen: SlotPickerScreen;
  onScreen: (screen: SlotPickerScreen) => void;
  onDone: () => void;
  keptUntilSave?: SlotPickerKeptUntilSave;
  slotsBefore?: readonly PlannerMealSlot[];
}) {
  const toPick = () => onScreen({ kind: "pick" });
  if (screen.kind === "category") {
    return (
      <ChangeSlotCategory
        slot={slot}
        slotCategories={pickers.slotCategories}
        onCancel={screen.fromPick ? toPick : onDone}
        onSaved={toPick}
        keptUntilSave={keptUntilSave}
      />
    );
  }
  if (screen.kind === "amount") {
    const value = slotFoodValue(screen.content, screen.id);
    const food = foodOptions(pickers, slot.slotCategoryId).find((option) => option.value === value);
    // Gone from what the slot can take since it was picked.
    const place = placeIn(meal, slotsBefore);
    if (food) {
      return <PickAmount slot={slot} food={food} place={place} onBack={toPick} onDone={onDone} keptUntilSave={keptUntilSave} />;
    }
  }
  return <PickFood meal={meal} slot={slot} pickers={pickers} onScreen={onScreen} onDone={onDone} keptUntilSave={keptUntilSave} />;
}

// On Edit Meal, the Slot Category the fill is checked against: the one on
// the form, which may not be saved yet.
function FormSlotCategory({ slot, keptUntilSave }: { slot: PlannerMealSlot; keptUntilSave?: SlotPickerKeptUntilSave }) {
  return keptUntilSave ? <input type="hidden" name="slotCategoryId" value={slot.slotCategoryId} /> : null;
}

// A Recipe or Product the picker offers, with its line under its name. A
// Recipe starts at its own Portions; a Product has its Default Unit. `value`
// is what the fill form sends for it, as slotFoodValue gives it.
export type FoodOption = { id: string; value: string; label: string; line: string } & (
  | { content: "recipe"; portions: number }
  | { content: "product"; defaultUnit: DefaultUnit }
);

// The non-Archived Recipes and Products carrying the slot's Slot Category, by
// name.
function foodOptions({ slotFoods }: SlotPickers, slotCategoryId: string): FoodOption[] {
  return toFoodOptions(
    pickableForSlot(slotFoods.recipes, slotCategoryId),
    pickableForSlot(slotFoods.products, slotCategoryId),
  );
}

// Recipes and Products as the picker lists them, by name: "Recipe · makes 4"
// or "Product · g".
export function toFoodOptions(
  recipeOptions: readonly SlotFoods["recipes"][number][],
  productOptions: readonly SlotFoods["products"][number][],
): FoodOption[] {
  const recipes = recipeOptions.map(({ id, label, portions }) => ({
    content: "recipe" as const,
    id,
    value: slotFoodValue("recipe", id),
    label,
    portions,
    line: t("planner.picker.recipeLine", { portions }),
  }));
  const products = productOptions.map(({ id, label, defaultUnit }) => ({
    content: "product" as const,
    id,
    value: slotFoodValue("product", id),
    label,
    defaultUnit,
    line: t("planner.picker.productLine", { unit: t(`unit.${defaultUnit}`) }),
  }));
  return [...recipes, ...products].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
}

// A slot action's form state, calling `onSaved` once it goes through. A
// refusal stays in the state, so the form shows why.
function useSlotAction<E extends SlotError>(
  slotAction: (slotId: string, previous: { error: E | null }, formData: FormData) => Promise<{ error: E | null }>,
  slotId: string,
  onSaved: () => void,
) {
  return useActionState(
    async (previous: { error: E | null }, formData: FormData) => {
      const next = await slotAction(slotId, previous, formData);
      if (!next.error) onSaved();
      return next;
    },
    { error: null },
  );
}

// The food to pick from: Leftovers first when the Meal Type allows them,
// then "All · Main Dish". With nothing carrying the category, it says so and
// offers New Recipe and New Product, with Leftovers after. Leftovers is saved
// on a tap; a Recipe or Product asks how much first.
function PickFood({
  meal,
  slot,
  pickers,
  onScreen,
  onDone,
  keptUntilSave,
}: {
  meal: PlannerMeal;
  slot: PlannerMealSlot;
  pickers: SlotPickers;
  onScreen: (screen: SlotPickerScreen) => void;
  onDone: () => void;
  keptUntilSave?: SlotPickerKeptUntilSave;
}) {
  const [state, action, pending] = useSlotAction(fillMealSlotAction, slot.id, onDone);
  const { allMessages } = useSlotErrors(state.error);
  const foods = foodOptions(pickers, slot.slotCategoryId);
  // Suggestions first, as the slot's own Suggestion box lists them.
  const suggestions = usePlannerSuggestions().bySlot.get(slot.id) ?? [];
  const suggested = suggestions.flatMap(({ content, id }) =>
    foods.filter((food) => food.value === slotFoodValue(content, id)),
  );
  const category = slot.slotCategoryLabel;
  const kind = pickers.slotCategories.find((option) => option.id === slot.slotCategoryId)?.kind ?? "role";
  const leftovers = meal.allowsLeftovers && (
    <button
      type="submit"
      name="food"
      value="leftovers"
      className={`${styles.slotPickerOption} ${styles.slotPickerLeftovers}`}
      disabled={pending}
    >
      <span className={styles.slotPickerOptionText}>
        <span className={styles.slotPickerOptionName}>{t("planner.leftovers")}</span>
        <span className={styles.slotPickerOptionLine}>{t("planner.picker.leftoversHint")}</span>
      </span>
      <ChevronIcon />
    </button>
  );

  return (
    <>
      <div className={styles.slotPickerScope}>
        <span className={styles.slotPickerScopeLabel}>
          {t("planner.picker.slot")} <FoodCategoryPill label={category} /> {t("planner.picker.onlyCarrying")}
        </span>
        <button type="button" className="button-quiet" onClick={() => onScreen({ kind: "category", fromPick: true })}>
          {t("planner.picker.changeCategory")}
        </button>
      </div>
      <form action={action} className={styles.slotPickerFood}>
        <FormSlotCategory slot={slot} keptUntilSave={keptUntilSave} />
        {foods.length > 0 ? (
          <>
            {suggested.length > 0 && (
              <FoodList
                heading={t("planner.picker.suggested")}
                foods={suggested}
                tag={(index) => t(index === 0 ? "planner.suggestion" : "planner.picker.alternative")}
                disabled={pending}
                onPick={(food) => onScreen({ kind: "amount", content: food.content, id: food.id })}
              />
            )}
            {leftovers}
            <FoodList
              heading={t("planner.picker.all", { category })}
              foods={foods}
              disabled={pending}
              onPick={(food) => onScreen({ kind: "amount", content: food.content, id: food.id })}
            />
          </>
        ) : (
          <>
            <div className={styles.slotPickerEmpty}>
              <p className={styles.slotPickerEmptyTitle}>{t("planner.picker.nothingTitle", { category })}</p>
              <p className={styles.slotPickerEmptyBody}>
                {t("planner.picker.nothingBody", { category, kind: t(`categories.${kind}`) })}
              </p>
              <p className={styles.slotPickerEmptyLinks}>
                <Link className="button" href="/recipes/new">
                  {t("planner.picker.newRecipe")}
                </Link>
                <Link className="button" href="/products/new">
                  {t("planner.picker.newProduct")}
                </Link>
              </p>
            </div>
            {leftovers}
          </>
        )}
        {allMessages()}
      </form>
      <SlotPickerFoot slot={slot} onDone={onDone} keptUntilSave={keptUntilSave} />
    </>
  );
}

// The food to pick from under `heading`, each a row with its name over its
// line, and beside its name `tag` of its place in the list when given.
export function FoodList({
  heading,
  foods,
  tag,
  disabled,
  onPick,
}: {
  heading: string;
  foods: FoodOption[];
  tag?: (index: number) => string;
  disabled: boolean;
  onPick: (food: FoodOption) => void;
}) {
  return (
    <section className={tag ? `${styles.slotPickerSection} ${styles.slotPickerSuggested}` : styles.slotPickerSection}>
      <h3 className="eyebrow">{heading}</h3>
      <ul className={styles.slotPickerList}>
        {foods.map((food, index) => (
          <li key={food.value}>
            <button type="button" className={styles.slotPickerOption} disabled={disabled} onClick={() => onPick(food)}>
              <span className={styles.slotPickerOptionText}>
                <span className={styles.slotPickerOptionName}>
                  {food.label}
                  {tag && <span className={styles.slotPickerOptionTag}>{tag(index)}</span>}
                </span>
                <span className={styles.slotPickerOptionLine}>{food.line}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// The picked food, its name over `line`, with Change, which goes back to the
// food.
export function PickedFood({
  food,
  line,
  disabled,
  onChangeFood,
}: {
  food: FoodOption;
  line: string;
  disabled: boolean;
  onChangeFood: () => void;
}) {
  return (
    <div className={styles.slotPickerPicked}>
      <span className={styles.slotPickerOptionText}>
        <span className={styles.slotPickerOptionName}>{food.label}</span>
        <span className={styles.slotPickerOptionLine}>{line}</span>
      </span>
      <button type="button" onClick={onChangeFood} disabled={disabled}>
        {t("planner.picker.change")}
      </button>
    </div>
  );
}

// How much of the picked Recipe or Product goes in the slot. It starts at
// what the slot holds when it holds the same food. Change and Back both go
// back to the food.
function PickAmount({
  slot,
  food,
  place,
  onBack,
  onDone,
  keptUntilSave,
}: {
  slot: PlannerMealSlot;
  food: FoodOption;
  place: PortionsPlace;
  onBack: () => void;
  onDone: () => void;
  keptUntilSave?: SlotPickerKeptUntilSave;
}) {
  const [state, action, pending] = useSlotAction(fillMealSlotAction, slot.id, onDone);
  return (
    <AmountForm
      categoryLabel={slot.slotCategoryLabel}
      food={food}
      startAmount={startingAmount(slot, food)}
      place={place}
      state={state}
      action={action}
      pending={pending}
      onChangeFood={onBack}
      onBack={onBack}
    >
      <FormSlotCategory slot={slot} keptUntilSave={keptUntilSave} />
    </AmountForm>
  );
}

// How much of `food` goes in a slot of `categoryLabel`: Portions, stepped
// with - and +, or a quantity in the Product's Default Unit, from
// `startAmount`. `action` sends the food and amount, with `children`, hidden
// fields of its own. `state.error` is why the last send was refused: an
// amount shows under its field, keeping what was typed, until it changes. Change goes to the food and
// Back a step back. A Recipe's Portions warn of what they would leave short
// at `place`, where it would go.
export function AmountForm({
  categoryLabel,
  food,
  startAmount,
  place,
  state,
  action,
  pending,
  onChangeFood,
  onBack,
  children,
}: {
  categoryLabel: string;
  food: FoodOption;
  startAmount: string;
  place?: PortionsPlace;
  state: { error: SlotError | null };
  action: (formData: FormData) => void;
  pending: boolean;
  onChangeFood: () => void;
  onBack: () => void;
  children?: ReactNode;
}) {
  const [amount, setAmount] = useState(startAmount);
  const { invalid, messages, watch, changed } = useSlotErrors(state.error, {
    from: state,
    check: () => {
      const only = new Set([food.id]);
      const parsed = parseMealSlotFill({ food: food.value, amount }, { recipeIds: only, productIds: only, allowsLeftovers: true });
      return parsed.ok ? [] : [parsed.error];
    },
  });
  const step = (by: number) => {
    setAmount(stepPortions(amount, by));
    changed("amount");
  };
  const fieldId = useId();
  const field = (
    <input
      id={fieldId}
      name="amount"
      inputMode={food.content === "recipe" ? "numeric" : "decimal"}
      autoComplete="off"
      value={amount}
      onChange={(event) => setAmount(event.target.value)}
      // Portions start at the Recipe's own, so - and + come first. A
      // quantity starts empty and waits for typing.
      autoFocus={food.content === "product"}
      {...invalid("amount")}
    />
  );

  return (
    <form action={action} className={styles.slotPickerAmount} {...watch}>
      <p className={styles.slotPickerScope}>
        <span className={styles.slotPickerScopeLabel}>
          {t("planner.picker.slot")} <FoodCategoryPill label={categoryLabel} />
        </span>
      </p>
      <PickedFood food={food} line={pickedLine(food)} disabled={pending} onChangeFood={onChangeFood} />
      <input type="hidden" name="food" value={food.value} />
      {children}
      <div className="form-field">
        {food.content === "recipe" ? (
          <>
            <label htmlFor={fieldId}>{t("planner.portions")}</label>
            <span className={styles.slotPickerStepper}>
              <button type="button" aria-label={t("planner.picker.portionsLess")} disabled={pending} onClick={() => step(-1)}>
                <StepIcon step="less" />
              </button>
              {field}
              <button type="button" aria-label={t("planner.picker.portionsMore")} disabled={pending} onClick={() => step(1)}>
                <StepIcon step="more" />
              </button>
            </span>
            {messages("amount")}
            <p className="field-hint">{t("planner.picker.portionsHint", { portions: food.portions })}</p>
            {place && <PortionsShortfall place={place} recipeId={food.id} portions={amount} />}
          </>
        ) : (
          <>
            <label htmlFor={fieldId}>{t("planner.picker.quantity")}</label>
            <span className={styles.slotPickerQuantity}>
              {field}
              <span className="field-unit">{t(`unit.${food.defaultUnit}`)}</span>
            </span>
            {messages("amount")}
            <p className="field-hint">{t("planner.picker.quantityHint", { product: food.label })}</p>
          </>
        )}
      </div>
      {messages("food")}
      {messages("slotCategory")}
      {messages(FORM_LEVEL)}
      <div className="sheet-actions">
        <button type="button" onClick={onBack} disabled={pending}>
          {t("planner.picker.back")}
        </button>
        <button type="submit" className="button-primary" disabled={pending}>
          {t("planner.picker.addToSlot")}
        </button>
      </div>
    </form>
  );
}

// The picked food's line: "Recipe · makes 4" or "Product · Default Unit pc".
function pickedLine(food: FoodOption): string {
  if (food.content === "recipe") return food.line;
  return t("planner.picker.pickedProductLine", { unit: t(`unit.${food.defaultUnit}`) });
}

// What the amount field starts at: what the slot holds when it holds this
// same food, else the Recipe's Portions, or nothing for a Product.
function startingAmount(slot: PlannerMealSlot, food: FoodOption): string {
  const held = slot.food;
  if (held.content === "recipe" && food.value === slotFoodValue("recipe", held.id)) return String(held.portions);
  if (held.content === "product" && food.value === slotFoodValue("product", held.id)) return String(held.quantity);
  return food.content === "recipe" ? String(food.portions) : "";
}

// Change Slot Category: the non-Archived Roles, then Kinds, with the slot's
// own picked and marked "now". An Archived one isn't listed, so nothing is
// picked. Saving keeps the food in the slot; with `keptUntilSave` it is kept on
// Edit Meal until Save, and picking none just stays.
function ChangeSlotCategory({
  slot,
  slotCategories,
  onCancel,
  onSaved,
  keptUntilSave,
}: {
  slot: PlannerMealSlot;
  slotCategories: SlotCategoryOption[];
  onCancel: () => void;
  onSaved: () => void;
  keptUntilSave?: SlotPickerKeptUntilSave;
}) {
  const [state, saveAction, pending] = useSlotAction(setMealSlotCategoryAction, slot.id, onSaved);
  const { invalid, allMessages } = useSlotErrors(state.error);
  const action = keptUntilSave
    ? (formData: FormData) => {
        const picked = formData.get("slotCategoryId");
        if (picked === null) return;
        keptUntilSave.setSlotCategory(String(picked));
        onSaved();
      }
    : saveAction;

  return (
    <form action={action} className={styles.slotCategoryForm}>
      <fieldset className={styles.slotCategoryChoices}>
        <legend>{t("planner.picker.categoryQuestion")}</legend>
        {slotCategories.map((category) => {
          const now = category.id === slot.slotCategoryId;
          const kind = t(`categories.${category.kind}`);
          return (
            <label key={category.id} className={styles.slotCategoryChoice}>
              <input
                type="radio"
                name="slotCategoryId"
                value={category.id}
                defaultChecked={now}
                {...invalid("slotCategory")}
              />
              <FoodCategoryPill label={category.label} />
              <span className={styles.slotCategoryKind}>{now ? t("planner.picker.now", { kind }) : kind}</span>
            </label>
          );
        })}
      </fieldset>
      <p className="field-hint">{t("planner.picker.categoryHint")}</p>
      {allMessages()}
      <div className="sheet-actions">
        <button type="button" onClick={onCancel} disabled={pending}>
          {t("planner.cancel")}
        </button>
        <button type="submit" className="button-primary" disabled={pending}>
          {t("planner.save")}
        </button>
      </div>
    </form>
  );
}

// The foot of the picker: Empty, when the slot holds something, Remove Slot,
// which asks first, and Cancel. Empty is written straight away; with
// `keptUntilSave`, Remove Slot is kept on Edit Meal until Save.
function SlotPickerFoot({
  slot,
  onDone,
  keptUntilSave,
}: {
  slot: PlannerMealSlot;
  onDone: () => void;
  keptUntilSave?: SlotPickerKeptUntilSave;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <div className={`sheet-actions ${styles.slotPickerFoot}`}>
      {slot.food.content !== "empty" && (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              await emptyMealSlotAction(slot.id);
              onDone();
            })
          }
        >
          {t("planner.emptySlot")}
        </button>
      )}
      <RemoveButton
        action={keptUntilSave ? async () => keptUntilSave.remove() : () => removeMealSlotAction(slot.id)}
        label={t("planner.removeSlot")}
        title={t("planner.removeSlotConfirm", { category: slot.slotCategoryLabel })}
      />
      <button type="button" onClick={onDone}>
        {t("planner.cancel")}
      </button>
    </div>
  );
}

// The › at the end of a row that opens something.
export function ChevronIcon() {
  return (
    <svg className={slotStyles.slotRowChevron} aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

// Why a slot's picking or adding was refused.
export type SlotError = keyof typeof MEAL_SLOT_ERROR_FIELDS;

// The refused field's props and its message, for a slot form.
export function useSlotErrors(error: SlotError | null, live?: LiveErrors<SlotError>) {
  return useFieldErrors(
    error ? [error] : [],
    (slotError) => MEAL_SLOT_ERROR_FIELDS[slotError],
    (slotError) => t(`planner.error.${slotError}`),
    live,
  );
}
