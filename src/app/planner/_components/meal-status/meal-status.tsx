"use client";

import type { ReactNode } from "react";
import type { MealCardStatus } from "@/core/meals";
import { formatMealDate, t } from "@/strings";
import type { PlannerMeal } from "../meal-card/meal-card";
import cardStyles from "../meal-card/meal-card.module.css";

// "✓ Confirmed", "↗ Confirmed · Untracked", "↗ Untracked", "◷ Unconfirmed",
// "◷ Unconfirmed · Untracked" or "⊘ Skipped": an icon and text, never a pill.
export function MealCardStatusLine({ status }: { status: MealCardStatus }) {
  return (
    <p className={[cardStyles.mealStatus, cardStyles[STATUS_CLASSES[status] ?? ""]].filter(Boolean).join(" ")}>
      <StatusIcon status={status} />
      {t(`planner.status.${status}`)}
    </p>
  );
}

// Its color: green once Confirmed, amber while Unconfirmed, grey otherwise.
const STATUS_CLASSES: Partial<Record<MealCardStatus, string>> = {
  confirmed: "mealStatusConfirmed",
  confirmedUntracked: "mealStatusConfirmedUntracked",
  unconfirmed: "mealStatusUnconfirmed",
  unconfirmedUntracked: "mealStatusUnconfirmedUntracked",
};

export function StatusIcon({ status }: { status: MealCardStatus }) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      {STATUS_ICONS[status]}
    </svg>
  );
}

// The clock an Unconfirmed Meal's status shows, for counts of them elsewhere.
export const UnconfirmedIcon = () => <StatusIcon status="unconfirmed" />;

const UNTRACKED_ICON = <path d="M7 17L17 7M8 7h9v9" />;

const UNCONFIRMED_ICON = (
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </>
);

const STATUS_ICONS: Record<MealCardStatus, ReactNode> = {
  confirmed: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  confirmedUntracked: UNTRACKED_ICON,
  untracked: UNTRACKED_ICON,
  unconfirmed: UNCONFIRMED_ICON,
  unconfirmedUntracked: UNCONFIRMED_ICON,
  skipped: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 5.6l12.8 12.8" />
    </>
  ),
};

// "Today · Thu 29 Oct · 12:30" over a sheet about a Meal, or without Today
// on another day.
export function mealSheetEyebrow(meal: PlannerMeal, today: string): string {
  return t(meal.date === today ? "planner.mealSheet.eyebrowToday" : "planner.mealSheet.eyebrow", {
    day: formatMealDate(meal.date),
    hour: meal.hour,
  });
}
