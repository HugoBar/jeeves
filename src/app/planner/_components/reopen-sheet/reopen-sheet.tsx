"use client";

import { mealCardStatus, reopensAs } from "@/core/meals";
import { formatQuantity, t, type StringKey } from "@/strings";
import { ConfirmSheet } from "../../../_components/sheet/sheet";
import { reopenMealAction } from "../../actions";
import type { PlannerMeal } from "../meal-card/meal-card";
import { MealCardStatusLine, mealSheetEyebrow } from "../meal-status/meal-status";
import styles from "./reopen-sheet.module.css";

// Asks before Reopening a Confirmed or Skipped Meal, saying where it goes and
// what goes back to Stock: exactly what its Confirmation took, or nothing for
// a Skipped or Untracked one. Cancel changes nothing. `today` is the viewer's
// date.
export function ReopenSheet({ meal, today, onClose }: { meal: PlannerMeal; today: string; onClose: () => void }) {
  const status = mealCardStatus(meal, today);
  return (
    <ConfirmSheet
      eyebrow={mealSheetEyebrow(meal, today)}
      title={t("planner.reopenSheet.title", { name: meal.name ?? meal.mealTypeLabel })}
      confirmLabel={t("planner.reopen")}
      onConfirm={async () => {
        const refused = await reopenMealAction(meal.id);
        return refused && t("planner.error.reopenStockTooLarge", { product: refused.stockTooLarge });
      }}
      onClose={onClose}
    >
      {status && <MealCardStatusLine status={status} />}
      <ul className="sheet-effects">
        <li className="sheet-effect-back">
          {t(reopensAs(meal, today) === "unconfirmed" ? "planner.reopenSheet.toUnconfirmed" : "planner.reopenSheet.toPlanned")}
        </li>
        {meal.addsBack.length > 0 ? (
          <li className="sheet-effect-add">{t("planner.reopenSheet.addsBack")}</li>
        ) : (
          <li className="sheet-effect-kept">{t(nothingAddedBack(meal))}</li>
        )}
      </ul>
      {meal.addsBack.length > 0 && (
        <div className={styles.reopenAddsBack}>
          <p className={styles.reopenAddsBackLabel}>{t("planner.reopenSheet.addsBackLabel")}</p>
          <dl>
            {meal.addsBack.map(({ name, defaultUnit, quantity }) => (
              <div key={name} className={styles.reopenAddsBackRow}>
                <dt>{name}</dt>
                <dd>{t("planner.reopenSheet.addsBackQuantity", { quantity: formatQuantity(quantity, defaultUnit) })}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </ConfirmSheet>
  );
}

// Why a Reopen adds nothing back: Skipped, Confirmed as Untracked, or
// Confirmed with nothing to take.
function nothingAddedBack(meal: PlannerMeal): StringKey {
  if (meal.status === "skipped") return "planner.reopenSheet.nothingSkipped";
  return meal.untracked ? "planner.reopenSheet.nothingUntracked" : "planner.reopenSheet.nothingConfirmed";
}
