"use client";

import { useId, useState, useTransition } from "react";
import { asksForAnotherFood, blockedByArchivedFood, confirmOrSkipAsksFirst, type MealCardStatus } from "@/core/meals";
import { localDate, localHour } from "@/core/planner";
import { formatList, formatQuantity, t, type StringKey } from "@/strings";
import { FoodCategoryPill } from "../../../_components/food-category-pill/food-category-pill";
import { AlertIcon, FormBanner } from "../../../_components/form-error/form-error";
import { Sheet } from "../../../_components/sheet/sheet";
import { viewerMoment, viewerToday } from "../../../_helpers/viewer-clock";
import { confirmMealAction, skipMealAction, type ConfirmMealError, type SkipMealError } from "../../actions";
import type { PlannerMeal, PlannerMealSlot, SlotPickers } from "../meal-card/meal-card";
import { mealSheetEyebrow, StatusIcon } from "../meal-status/meal-status";
import { SlotPickerSheet } from "../slot-picker/slot-picker";
import { archivedFoodNote, isArchivedFood, SlotFoodName, slotAmount } from "../slot-row/slot-row";
import styles from "./confirm-sheet.module.css";
import cardStyles from "../meal-card/meal-card.module.css";

export type ConfirmOrSkipError = ConfirmMealError | SkipMealError;

// Confirm, or "Confirm or skip" once the Meal is Unconfirmed, for a Meal dated
// today or earlier. It opens the Confirm sheet, which asks first when the
// Meal is later today: it may not have happened yet.
export function ConfirmOrSkipMeal({
  meal,
  today,
  unconfirmed,
  pickers,
}: {
  meal: PlannerMeal;
  today: string;
  unconfirmed: boolean;
  pickers: SlotPickers;
}) {
  // Whether it asks first, worked out from the clock when the sheet opens.
  const [open, setOpen] = useState<{ notYet: boolean } | null>(null);
  return (
    <>
      <button
        type="button"
        className={`${unconfirmed ? "button-warning" : "button-primary"} ${cardStyles.mealCardConfirm}`}
        onClick={() => {
          const now = viewerMoment();
          setOpen({ notYet: confirmOrSkipAsksFirst(meal, { date: localDate(now), hour: localHour(now) }) });
        }}
      >
        {t(unconfirmed ? "planner.confirmOrSkip" : "planner.confirm")}
      </button>
      {open && (
        <ConfirmMealSheet meal={meal} today={today} notYet={open.notYet} pickers={pickers} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

// What happened at a Meal, as the Confirm sheet offers it.
export type ConfirmOutcome = "asPlanned" | "untracked" | "skipped";

const CONFIRM_OUTCOMES: { outcome: ConfirmOutcome; icon: MealCardStatus }[] = [
  { outcome: "asPlanned", icon: "confirmed" },
  { outcome: "untracked", icon: "untracked" },
  { outcome: "skipped", icon: "skipped" },
];

// Confirming a Meal: what was eaten, each slot with Edit, which opens the slot
// picker over the sheet, and what happened: Eaten as planned, "Eaten, but not
// from the Pantry" (Confirmed as Untracked) or Skipped. Skipped hides the
// slots. `notYet` is a Meal later today: the sheet asks first, and its button
// says "anyway". While an Archived Recipe or Product must be changed, both
// Confirm outcomes are off and say why; Skipped still works. A refusal shows
// in red, with nothing written. Cancel changes nothing. `today` is the
// viewer's date.
export function ConfirmMealSheet({
  meal,
  today,
  notYet,
  pickers,
  onClose,
}: {
  meal: PlannerMeal;
  today: string;
  notYet: boolean;
  pickers: SlotPickers;
  onClose: () => void;
}) {
  const [outcome, setOutcome] = useState<ConfirmOutcome>("asPlanned");
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  // Stays until another outcome is picked or a slot is edited, with the
  // button off meanwhile, as retrying unchanged would be refused again.
  const [refused, setRefused] = useState<ConfirmOrSkipError | null>(null);
  const [pending, startTransition] = useTransition();
  const outcomeName = useId();
  const skipping = outcome === "skipped";
  const editingSlot = meal.slots.find((slot) => slot.id === editingSlotId);
  const archivedFoods = meal.slots.filter((slot) => asksForAnotherFood(meal, isArchivedFood(slot.food), today));
  const blocked = !skipping && blockedByArchivedFood(meal, meal.slots.map((slot) => isArchivedFood(slot.food)), today);

  const submit = () =>
    startTransition(async () => {
      const error = skipping
        ? await skipMealAction(meal.id, viewerToday())
        : await confirmMealAction(meal.id, outcome === "untracked", viewerToday());
      if (error) setRefused(error);
      else onClose();
    });

  return (
    <>
      <Sheet
        eyebrow={mealSheetEyebrow(meal, today)}
        title={t("planner.confirmSheet.title", { name: meal.name ?? meal.mealTypeLabel })}
        className={styles.confirmSheet}
        busy={pending}
        onClose={onClose}
      >
        {!skipping && meal.slots.length > 0 && (
          <div className={styles.confirmSlots}>
            <p className={styles.confirmSlotsLabel}>{t("planner.confirmSheet.slotsLabel")}</p>
            <ul className={styles.confirmSlotList}>
              {meal.slots.map((slot) => (
                <ConfirmSlotRow
                  key={slot.id}
                  slot={slot}
                  asksForFood={archivedFoods.includes(slot)}
                  disabled={pending}
                  onEdit={() => setEditingSlotId(slot.id)}
                />
              ))}
            </ul>
          </div>
        )}
        <fieldset className={styles.confirmOutcomes} disabled={pending}>
          <legend className="visually-hidden">{t("planner.confirmSheet.outcomes")}</legend>
          {CONFIRM_OUTCOMES.map(({ outcome: option, icon }) => (
            <label key={option} className={styles.confirmOutcome}>
              <input
                type="radio"
                name={outcomeName}
                value={option}
                checked={outcome === option}
                onChange={() => {
                  setOutcome(option);
                  setRefused(null);
                }}
              />
              <span className={styles.confirmOutcomeText}>
                <span className={styles.confirmOutcomeName}>
                  <StatusIcon status={icon} />
                  {t(`planner.confirmSheet.${option}`)}
                </span>
                <span className={styles.confirmOutcomeHint}>{t(`planner.confirmSheet.${option}Hint`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {/* Refused as a unit can't convert: only the red message says why, not this too. */}
        {refused?.error !== "unconvertible" && <TakesFromStock meal={meal} outcome={outcome} />}
        {notYet && !refused && !blocked && (
          <div className="banner">
            <AlertIcon />
            <p>{t(skipping ? "planner.skipToday" : "planner.confirmToday")}</p>
          </div>
        )}
        {blocked && !refused && (
          <div className="banner">
            <AlertIcon />
            <p>{archivedFoodsBanner(archivedFoods)}</p>
          </div>
        )}
        {/* Why, and that nothing was taken, in one message. */}
        {refused && (
          <FormBanner>
            {confirmOrSkipErrorMessage(refused)} {t("planner.confirmSheet.nothingLeft")}
          </FormBanner>
        )}
        <div className="sheet-actions">
          <button type="button" onClick={onClose} disabled={pending}>
            {t("planner.cancel")}
          </button>
          <button type="button" className="button-primary" disabled={pending || refused !== null || blocked} onClick={submit}>
            {t(confirmSheetButton(outcome, notYet))}
          </button>
        </div>
      </Sheet>
      {/* Beside the sheet, not in it, so closing the picker leaves it open. */}
      {editingSlot && (
        <SlotPickerSheet
          meal={meal}
          slot={editingSlot}
          pickers={pickers}
          onClose={() => {
            setEditingSlotId(null);
            setRefused(null);
          }}
        />
      )}
    </>
  );
}

// The Confirm sheet's main button, for what happened: Confirm, "Confirm as
// Untracked" or "Skip Meal", or "Confirm anyway" and "Skip anyway" for a
// Meal later today.
function confirmSheetButton(outcome: ConfirmOutcome, notYet: boolean): StringKey {
  if (outcome === "skipped") return notYet ? "planner.skipAnyway" : "planner.skipMeal";
  if (notYet) return "planner.confirmAnyway";
  return outcome === "untracked" ? "planner.confirmUntracked" : "planner.confirm";
}

// Why Confirm is off: the one Archived Recipe or Product to change, or each.
function archivedFoodsBanner(slots: readonly PlannerMealSlot[]): string {
  if (slots.length > 1) return t("planner.confirmSheet.archivedFoods");
  return t(slots[0]!.food.content === "recipe" ? "planner.confirmSheet.archivedRecipe" : "planner.confirmSheet.archivedProduct");
}

// A slot on the Confirm sheet: its pill and food, its amount, and Edit. An
// empty one says it deducts nothing; one that `asksForFood` asks to pick
// another in place of its Archived Recipe or Product.
function ConfirmSlotRow({
  slot,
  asksForFood,
  disabled,
  onEdit,
}: {
  slot: PlannerMealSlot;
  asksForFood: boolean;
  disabled: boolean;
  onEdit: () => void;
}) {
  const empty = slot.food.content === "empty";
  const showsAmount = slot.food.content === "recipe" || slot.food.content === "product";
  return (
    <li className={empty ? `${styles.confirmSlot} ${styles.confirmSlotEmpty}` : styles.confirmSlot}>
      <FoodCategoryPill label={slot.slotCategoryLabel} archived={slot.slotCategoryArchived} />
      <span className={styles.confirmSlotFood}>
        {empty ? (
          <>
            <span className={styles.confirmSlotNone}>{t("planner.confirmSheet.empty")}</span>
            <span className={styles.confirmSlotHint}>{t("planner.confirmSheet.emptyHint")}</span>
          </>
        ) : (
          <>
            <SlotFoodName food={slot.food} tagsArchived={!asksForFood} />
            {asksForFood && <span className={styles.confirmSlotNote}>{archivedFoodNote(slot.food)}</span>}
          </>
        )}
      </span>
      {showsAmount && <span className={styles.confirmSlotAmount}>{slotAmount(slot.food)}</span>}
      <button
        type="button"
        className={styles.confirmSlotEdit}
        aria-label={t("planner.confirmSheet.editSlot", { category: slot.slotCategoryLabel })}
        disabled={disabled}
        onClick={onEdit}
      >
        {t("planner.confirmSheet.edit")}
      </button>
    </li>
  );
}

// The Confirm sheet's "Takes from Stock": each Product and "− 300 g", what
// Eaten as planned deducts, in amber with why when Stock is short and the
// deduction clamps at 0. Otherwise it says why nothing leaves Stock: the
// outcome picked, an Untracked Meal, the slots, or the refusal Confirm
// would give.
function TakesFromStock({ meal, outcome }: { meal: PlannerMeal; outcome: ConfirmOutcome }) {
  const listed = outcome === "asPlanned" && !meal.untracked && meal.takes.ok ? meal.takes.products : [];
  return (
    <div className={styles.confirmTakes}>
      <p className={styles.confirmTakesLabel}>{t("planner.confirmSheet.takesLabel")}</p>
      {listed.length > 0 ? (
        <ul className={styles.confirmTakeList}>
          {listed.map(({ name, defaultUnit, needs, takes }) => {
            const short = takes < needs;
            return (
              <li key={name} className={short ? `${styles.confirmTake} ${styles.confirmTakeShort}` : styles.confirmTake}>
                <span className="confirm-take-name">{name}</span>
                <span className={styles.confirmTakeAmount}>
                  {t("planner.confirmSheet.takesQuantity", { quantity: formatQuantity(takes, defaultUnit) })}
                </span>
                {short && (
                  <p className={styles.confirmTakeWarning}>
                    <AlertIcon />
                    {t("planner.confirmSheet.takesShort", {
                      needs: formatQuantity(needs, defaultUnit),
                      stock: formatQuantity(takes, defaultUnit),
                      name,
                      flag: t("stock.suspect"),
                    })}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.confirmTakesNote}>{nothingTaken(meal, outcome)}</p>
      )}
    </div>
  );
}

// Why the Confirm sheet's "Takes from Stock" lists nothing.
function nothingTaken(meal: PlannerMeal, outcome: ConfirmOutcome): string {
  if (outcome === "skipped") return t("planner.confirmSheet.takesSkipped");
  if (outcome === "untracked" || meal.untracked) return t("planner.confirmSheet.takesUntracked");
  if (!meal.takes.ok) return confirmOrSkipErrorMessage(meal.takes);
  if (meal.slots.length === 0) return t("planner.confirmSheet.takesNoSlots");
  const empty = meal.slots.filter((slot) => slot.food.content === "empty").map((slot) => slot.slotCategoryLabel);
  // Each once, however many slots hold it.
  const recipes = [...new Set(meal.slots.flatMap(({ food }) => (food.content === "recipe" ? [food.label] : [])))];
  const reasons = [
    ...(meal.slots.some((slot) => slot.food.content === "leftovers") ? [t("planner.confirmSheet.takesLeftovers")] : []),
    ...(empty.length > 0
      ? [t(empty.length === 1 ? "planner.confirmSheet.takesEmptyOne" : "planner.confirmSheet.takesEmptyMany", { categories: formatList(empty) })]
      : []),
    ...(recipes.length > 0
      ? [
          t(recipes.length === 1 ? "planner.confirmSheet.takesNoIngredientsOne" : "planner.confirmSheet.takesNoIngredientsMany", {
            recipes: formatList(recipes),
          }),
        ]
      : []),
  ];
  return t("planner.confirmSheet.takesNothing", { reasons: formatList(reasons) });
}

// "Can't confirm: Flour has no Density, so 1 cup can't be converted to g. ..."
export function confirmOrSkipErrorMessage(error: ConfirmOrSkipError): string {
  if (error.error === "notConfirmable") return t("planner.error.notConfirmable");
  if (error.error === "notSkippable") return t("planner.error.notSkippable");
  if (error.error === "archivedFood") return t("planner.error.archivedFood");
  return t(`planner.error.${error.code}`, {
    product: error.product.name,
    quantity: formatQuantity(error.amount, error.unit),
    defaultUnit: t(`unit.${error.product.defaultUnit}`),
  });
}
