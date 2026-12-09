"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { canChangeMeal, canConfirmOrSkip, canReopen, isUnconfirmed, mealCardStatus, type MealStatus } from "@/core/meals";
import type { CategoryKind } from "@/core/food-categories";
import type { Weekday } from "@/core/meal-series";
import type { AddedBack, ConfirmTakes } from "@/db/confirmation";
import type { MealSeriesState } from "@/db/meals";
import type { ForOldest, Week } from "@/core/planner";
import type { DefaultUnit } from "@/core/units";
import { formatDayHeading, formatRepeats, t } from "@/strings";
import { AddSlotSheet } from "../add-slot/add-slot";
import { fillEmptySlotsAction } from "../../actions";
import { ConfirmOrSkipMeal } from "../confirm-sheet/confirm-sheet";
import { DeleteMealSheet } from "../delete-meal-sheet/delete-meal-sheet";
import { MealCardStatusLine } from "../meal-status/meal-status";
import { ReopenSheet } from "../reopen-sheet/reopen-sheet";
import { SlotRow } from "../slot-row/slot-row";
import { freshSlotIds, usePlannerSuggestions } from "../suggestions/suggestions";
import styles from "./meal-card.module.css";
import slotStyles from "../slot-row/slot-row.module.css";

// A Meal with what its card shows. Its Meal Type may be Archived: the Meal
// keeps it.
export interface PlannerMeal {
  id: string;
  date: string;
  hour: string;
  createdAt: Date;
  name: string | null;
  mealTypeLabel: string;
  mealTypeArchived: boolean;
  // Whether the Meal Type allows Leftovers in its slots.
  allowsLeftovers: boolean;
  status: MealStatus;
  untracked: boolean;
  // Its Meal Series' days, Monday first; null if it is in none.
  repeats: Weekday[] | null;
  // When its Meal Series started and whether it ended; null if it is in none.
  series: MealSeriesState | null;
  slots: PlannerMealSlot[];
  // What Reopening it adds back to Stock, by Product name: exactly what its
  // Confirmation took. Empty unless it is Confirmed and took something.
  addsBack: AddedBack[];
  // What Confirming it as planned would take from Stock now, or why Confirm
  // would refuse. Nothing for a Meal that is Untracked, Confirmed or Skipped.
  takes: ConfirmTakes;
}

// A Meal Slot with what its card shows. Its Slot Category may be Archived:
// the slot keeps it until it is changed.
export interface PlannerMealSlot {
  id: string;
  slotCategoryId: string;
  slotCategoryLabel: string;
  slotCategoryArchived: boolean;
  food: PlannerSlotFood;
  // Its warnings worked out from each first day a viewer could still be
  // asked about, as the server can't know the viewer's date; the slot shows
  // the viewer's own (forViewer). Each is null when the slot has nothing to
  // warn about, or its Meal is Untracked, Confirmed or Skipped.
  warnings: ForOldest<SlotWarnings | null>[];
}

// What a slot's warnings show: each Product it is short of by its name, with
// the amount short in its Default Unit, and the names of Products whose
// Ingredient cannot be converted, so their Stock cannot be projected.
export interface SlotWarnings {
  shortfalls: { name: string; amount: number; defaultUnit: DefaultUnit }[];
  unprojectable: string[];
}

// What a Meal Slot holds, as its card shows it. Its Recipe or Product may be
// Archived: the slot keeps it.
export type PlannerSlotFood =
  | { content: "empty" | "leftovers" }
  | { content: "recipe"; id: string; label: string; portions: number; archived: boolean }
  | { content: "product"; id: string; label: string; quantity: number; defaultUnit: DefaultUnit; archived: boolean };

// The non-Archived Recipes and Products a slot's fill picker can offer, each
// with its Food Categories (a Recipe's final ones), by the label the user sees.
export interface SlotFoods {
  recipes: (PickerOption & { portions: number; categoryIds: string[] })[];
  products: (PickerOption & { defaultUnit: DefaultUnit; categoryIds: string[] })[];
}

// A Meal Type, Meal Template or Food Category a picker offers, by the label
// the user sees.
export interface PickerOption {
  id: string;
  label: string;
}

// A Food Category a Slot Category picker offers. Its Role or Kind decides
// whether a slot added by hand can take it.
export interface SlotCategoryOption extends PickerOption {
  kind: CategoryKind;
}

// A Meal Template as Add a Meal offers it, with what New Meal copies from it:
// its name as `label`, hour, Meal Type and its slots' Slot Categories, in
// order. Its Meal Type and Slot Categories may be Archived: a Meal copied
// from it keeps them, unless they are changed on the form.
export interface TemplateOption extends PickerOption {
  hour: string;
  mealType: PickerOption & { archived: boolean };
  slots: { slotCategoryId: string; label: string; archived: boolean }[];
}

// What the planner's pickers offer: Meal Types, Food Categories, Recipes and
// Products that are not Archived, and every Meal Template, by Meal Type.
// `archivedSlotCategories` are the Archived Food Categories a template still
// uses, so a slot copied from it can show its name.
export interface Pickers {
  mealTypes: PickerOption[];
  templates: TemplateOption[];
  slotCategories: SlotCategoryOption[];
  archivedSlotCategories: PickerOption[];
  slotFoods: SlotFoods;
}

// What a slot's picker offers: Slot Categories and food.
export type SlotPickers = Pick<Pickers, "slotCategories" | "slotFoods">;

export type { Week };

// A Meal on its day. Its slots are changed in place; `onEdit` opens Edit Meal
// in the side panel. A Confirmed or Skipped Meal is read-only: it can only be
// Reopened.
export function MealCard({
  meal,
  today,
  pickers,
  onEdit,
}: {
  meal: PlannerMeal;
  today: string;
  pickers: SlotPickers;
  onEdit: () => void;
}) {
  const [addingSlot, setAddingSlot] = useState(false);
  const [reopening, setReopening] = useState(false);
  const label = meal.name ?? meal.mealTypeLabel;
  const changeable = canChangeMeal(meal);
  const status = mealCardStatus(meal, today);
  const unconfirmed = isUnconfirmed(meal, today);
  const { bySlot, filled, onFilled } = usePlannerSuggestions();
  const fresh = freshSlotIds(meal, filled);
  // "Use all" once two or more slots have a Suggestion that can go straight
  // in. It is sent every slot with one, so its result can say which were
  // left empty for want of a quantity.
  const suggested = changeable ? meal.slots.filter((slot) => bySlot.has(slot.id)).map((slot) => slot.id) : [];
  const usable = suggested.filter((slotId) => bySlot.get(slotId)![0]!.fill !== null).length;
  const [usingAll, startUsingAll] = useTransition();

  const tint = unconfirmed ? ` ${styles.mealCardUnconfirmed}` : meal.status === "skipped" ? ` ${styles.mealCardSkipped}` : "";
  return (
    <article className={`${styles.mealCard} ${styles.inPlannerDay}${tint}`}>
      <div className={styles.mealCardHead}>
        <div className={styles.mealCardTitle}>
          <p className={styles.mealCardEyebrow}>{t("planner.mealEyebrow", { mealType: meal.mealTypeLabel, hour: meal.hour })}</p>
          <h3 className={styles.mealCardName}>{label}</h3>
          {meal.repeats && <MealRepeatsLine repeats={meal.repeats} />}
          {meal.mealTypeArchived && <span className="tag">{t("planner.mealTypeArchived")}</span>}
        </div>
        {status && <MealCardStatusLine status={status} />}
        {changeable && !unconfirmed && (
          <MealMenu meal={meal} label={label} onEdit={onEdit} onAddSlot={() => setAddingSlot(true)} />
        )}
        {canReopen(meal) && (
          <button type="button" className={styles.mealCardReopen} onClick={() => setReopening(true)}>
            {t("planner.reopen")}
          </button>
        )}
        {reopening && <ReopenSheet meal={meal} today={today} onClose={() => setReopening(false)} />}
      </div>
      {meal.slots.length > 0 && (
        <ol className={slotStyles.slotList} aria-label={t("planner.slots")}>
          {meal.slots.map((slot) => (
            // Kept across a Slot Category change, so its picker stays open
            // and goes on to the food for the new one.
            <SlotRow
              key={slot.id}
              slot={slot}
              meal={meal}
              today={today}
              changeable={changeable}
              pickers={pickers}
              fresh={fresh.has(slot.id)}
            />
          ))}
        </ol>
      )}
      {usable > 1 && (
        <button
          type="button"
          className={styles.mealCardUseAll}
          disabled={usingAll}
          onClick={() =>
            startUsingAll(async () => {
              onFilled(await fillEmptySlotsAction(suggested, today), false);
            })
          }
        >
          {t("planner.suggestion.useAll", { count: usable })}
        </button>
      )}
      {changeable && (
        <div className={styles.mealCardFoot}>
          <button type="button" className={styles.mealCardAdd} onClick={() => setAddingSlot(true)}>
            {t("planner.addSlot")}
          </button>
          {canConfirmOrSkip(meal, today) && (
            <ConfirmOrSkipMeal meal={meal} today={today} unconfirmed={unconfirmed} pickers={pickers} />
          )}
        </div>
      )}
      {changeable && addingSlot && <AddSlotSheet meal={meal} pickers={pickers} onClose={() => setAddingSlot(false)} />}
    </article>
  );
}

// ⋯ on a Planned Meal's card, opening what the card doesn't show itself: Edit
// Meal, Add slot and Delete this Meal. It drops under the button on desktop
// and rises from the foot of the screen on phone. Escape, a tap outside or
// picking an item closes it. Delete asks first in a sheet, which stays open
// once the menu has closed. An Unconfirmed Meal gets no menu: it is settled
// by Confirm or Skip.
function MealMenu({
  meal,
  label,
  onEdit,
  onAddSlot,
}: {
  meal: PlannerMeal;
  label: string;
  onEdit: () => void;
  onAddSlot: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    function closeOutside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // Handled, so a side panel behind stays open.
      event.preventDefault();
      setOpen(false);
      button.current?.focus();
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  // Focus goes back on ⋯ first, so the delete sheet returns it there.
  const pick = (then: () => void) => () => {
    button.current?.focus();
    setOpen(false);
    then();
  };
  return (
    <div ref={root} className={styles.mealMenu}>
      <button
        ref={button}
        type="button"
        className={styles.mealMenuButton}
        aria-label={t("planner.menu.label")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open && (
        <MealMenuList
          id={menuId}
          meal={meal}
          label={label}
          onEdit={pick(onEdit)}
          onAddSlot={pick(onAddSlot)}
          onDelete={pick(() => setDeleting(true))}
        />
      )}
      {deleting && <DeleteMealSheet meal={meal} label={label} onClose={() => setDeleting(false)} />}
    </div>
  );
}

// The Meal menu's items under "THU 29 · LUNCH · 12:30" and the Meal's name.
export function MealMenuList({
  id,
  meal,
  label,
  onEdit,
  onAddSlot,
  onDelete,
}: {
  id?: string;
  meal: PlannerMeal;
  label: string;
  onEdit: () => void;
  onAddSlot: () => void;
  onDelete: () => void;
}) {
  return (
    <div id={id} role="menu" aria-label={t("planner.menu.label")} className={styles.mealMenuList}>
      <div className={styles.mealMenuHead}>
        <p className={styles.mealMenuEyebrow}>
          {t("planner.menu.eyebrow", {
            day: formatDayHeading(meal.date),
            mealType: meal.mealTypeLabel,
            hour: meal.hour,
          })}
        </p>
        <p className={styles.mealMenuName}>{label}</p>
      </div>
      <button type="button" role="menuitem" onClick={onEdit}>
        {t("planner.menu.editMeal")}
      </button>
      <button type="button" role="menuitem" onClick={onAddSlot}>
        {t("planner.menu.addSlot")}
      </button>
      <button type="button" role="menuitem" className={styles.mealMenuDelete} onClick={onDelete}>
        {t("planner.menu.deleteMeal")}
      </button>
    </div>
  );
}

// "↻ Repeats Mon to Fri", under a Meal Series' Meal's name.
export function MealRepeatsLine({ repeats }: { repeats: readonly Weekday[] }) {
  return (
    <p className={styles.mealCardRepeats}>
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 12a8 8 0 1 1-2.34-5.66" />
        <path d="M20 4v4.5h-4.5" />
      </svg>
      {formatRepeats(repeats)}
    </p>
  );
}
