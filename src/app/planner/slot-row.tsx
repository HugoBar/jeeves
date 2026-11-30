"use client";

import { useState } from "react";
import { asksForAnotherFood } from "@/core/meals";
import { shortfallUrgency } from "@/core/projected-stock";
import { formatPortions, formatQuantity, t } from "@/strings";
import { FoodCategoryPill } from "../food-category-pill";
import { AlertIcon } from "../form-error";
import type { PlannerMeal, PlannerMealSlot, PlannerSlotFood, SlotPickers, SlotWarnings } from "./meal-card";
import { ChevronIcon, SlotPickerSheet, startScreen, type SlotPickerScreen } from "./slot-picker";
import { SlotSuggestionBox, usePlannerSuggestions } from "./suggestions";

// Strips at the foot of a slot: "Short 100 g Spinach", red when the Meal is
// a day away or less, amber otherwise, and a grey "Can't project Olive oil:
// its unit does not convert". They never block saving.
function SlotWarningStrips({ warnings, mealDate, today }: { warnings: SlotWarnings; mealDate: string; today: string }) {
  return (
    <>
      {warnings.shortfalls.length > 0 && (
        <div className={`slot-strip slot-strip-${shortfallUrgency(mealDate, today)}`} role="status">
          {warnings.shortfalls.map(({ name, amount, defaultUnit }) => (
            <p key={name}>
              <AlertIcon />
              {t("planner.shortfall", { quantity: formatQuantity(amount, defaultUnit), name })}
            </p>
          ))}
        </div>
      )}
      {warnings.unprojectable.length > 0 && (
        <div className="slot-strip slot-strip-neutral" role="status">
          {warnings.unprojectable.map((name) => (
            <p key={name}>
              <AlertIcon />
              {t("planner.cannotProject", { name })}
            </p>
          ))}
        </div>
      )}
    </>
  );
}

// A slot on its Meal's card: its Slot Category pill, its Portions or quantity
// and a chevron, over its food. On a Planned Meal a tap opens the slot
// slot picker; a Confirmed or Skipped Meal's slots show as they were. An
// Archived Slot Category is struck through and asks for another, which opens
// the picker on Change Slot Category, since no food can be picked for it.
// An Archived Recipe or Product in a Meal today or later asks for another,
// and a tap still opens the picker on its food.
export function SlotRow({
  slot,
  meal,
  today,
  changeable,
  pickers,
  fresh,
}: {
  slot: PlannerMealSlot;
  meal: PlannerMeal;
  today: string;
  changeable: boolean;
  pickers: SlotPickers;
  // Just filled by "Fill empty slots", so it shows highlighted.
  fresh: boolean;
}) {
  // The picker's first screen while it is open.
  const [picking, setPicking] = useState<SlotPickerScreen | null>(null);
  const open = picking !== null;
  const toggle = () => setPicking(open ? null : startScreen(slot));
  const suggestions = usePlannerSuggestions().bySlot.get(slot.id);
  const archived = slot.slotCategoryArchived;
  const asksForCategory = changeable && archived;
  const tappable = changeable && !archived;
  // The category is asked for first: no food can be picked until it changes.
  const asksForFood = !archived && asksForAnotherFood(meal, isArchivedFood(slot.food), today);
  const summary = (
    <SlotSummary slot={slot} showAmount={!asksForCategory} chevron={tappable} tagsArchived={!asksForFood} />
  );
  const dashed = slot.food.content === "empty" || archived || asksForFood;
  const className = `slot-row${dashed ? " slot-row-dashed" : ""}${fresh ? " slot-row-fresh" : ""}`;
  return (
    <li className={className}>
      {tappable ? (
        <button type="button" className="slot-row-main" aria-expanded={open} onClick={toggle}>
          {summary}
        </button>
      ) : (
        <div className="slot-row-main">{summary}</div>
      )}
      {asksForFood && (
        <div className="slot-row-archived">
          <p className="slot-row-archived-note">{archivedFoodNote(slot.food)}</p>
        </div>
      )}
      {asksForCategory && (
        <div className="slot-row-archived">
          <p className="slot-row-archived-note">{t("planner.slotArchived")}</p>
          <button type="button" aria-expanded={open} onClick={toggle}>
            {t("planner.pickAnotherCategory")}
          </button>
        </div>
      )}
      {tappable && slot.food.content === "empty" && suggestions && (
        <SlotSuggestionBox
          slot={slot}
          suggestions={suggestions}
          onAskQuantity={({ content, id }) => setPicking({ kind: "amount", content, id })}
        />
      )}
      {picking && (
        <SlotPickerSheet
          meal={meal}
          slot={slot}
          pickers={pickers}
          start={picking}
          onClose={() => setPicking(null)}
        />
      )}
      {slot.warnings && <SlotWarningStrips warnings={slot.warnings} mealDate={meal.date} today={today} />}
    </li>
  );
}

// A slot's Slot Category pill, with its Portions or quantity and a chevron
// beside it when shown, over its food, tagged Archived if `tagsArchived`.
export function SlotSummary({
  slot,
  showAmount,
  chevron,
  tagsArchived = true,
}: {
  slot: PlannerMealSlot;
  showAmount: boolean;
  chevron: boolean;
  tagsArchived?: boolean;
}) {
  return (
    <>
      <span className="slot-row-top">
        <FoodCategoryPill label={slot.slotCategoryLabel} archived={slot.slotCategoryArchived} />
        {showAmount && (
          <span className="slot-row-end">
            <span className="slot-row-amount">{slotAmount(slot.food)}</span>
            {chevron && <ChevronIcon />}
          </span>
        )}
      </span>
      <SlotFoodName food={slot.food} tagsArchived={tagsArchived} />
    </>
  );
}

// Whether a slot holds a Recipe or Product that was Archived since.
export function isArchivedFood(food: PlannerSlotFood): boolean {
  return (food.content === "recipe" || food.content === "product") && food.archived;
}

// "Recipe archived - pick another" or "Product archived - pick another".
export function archivedFoodNote(food: PlannerSlotFood): string {
  return t(food.content === "recipe" ? "planner.recipeArchived" : "planner.productArchived");
}

// "2 portions", "250 g", "Deducts nothing" or "Not chosen yet" beside the pill.
export function slotAmount(food: PlannerSlotFood): string {
  switch (food.content) {
    case "recipe":
      return formatPortions(food.portions);
    case "product":
      return formatQuantity(food.quantity, food.defaultUnit);
    case "leftovers":
      return t("planner.deductsNothing");
    case "empty":
      return t("planner.notChosen");
  }
}

// What a slot holds, under its pill. A Recipe or Product removed since stays,
// tagged Archived unless `tagsArchived` is false, where a note says so instead.
export function SlotFoodName({ food, tagsArchived = true }: { food: PlannerSlotFood; tagsArchived?: boolean }) {
  switch (food.content) {
    case "empty":
      return null;
    case "leftovers":
      return <span className="slot-row-food">{t("planner.leftovers")}</span>;
    case "recipe":
    case "product":
      return (
        <span className="slot-row-food">
          {food.label}
          {food.archived && tagsArchived && <span className="planner-tag">{t("planner.foodArchived")}</span>}
        </span>
      );
  }
}
