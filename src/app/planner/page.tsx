import { connection } from "next/server";
import { plannerRange, unconfirmedFrom } from "@/core/planner";
import { getDb } from "@/db";
import { listMeals } from "@/db/meals";
import { listMealTypePriorities } from "@/db/meal-types";
import { DueRepeats } from "../_components/due-repeats/due-repeats";
import { loadSuggestionContext } from "@/db/suggestions";
import { Planner } from "./planner";
import { loadPickers, toPlannerMeals } from "./planner-data";
import styles from "./planner.module.css";

export default async function PlannerPage() {
  // Read from the database on every request, never at build time.
  await connection();
  const db = getDb();
  // Which two weeks show depends on the viewer's date, known only in the
  // browser, so this loads every Meal any viewer's two weeks could hold.
  const utcToday = new Date().toISOString().slice(0, 10);
  const { from, to } = plannerRange(utcToday);
  const [meals, pickers, suggestions, priorities] = await Promise.all([
    listMeals(db, from, to),
    loadPickers(db),
    // Worked out in the browser, which knows how many days away each Meal is.
    loadSuggestionContext(db, from, to),
    // New Meal's Shortfall warning places the Meal by its Meal Type's.
    listMealTypePriorities(db),
  ]);
  // Every Meal before the last day shown takes Stock from the ones shown.
  const plannerMeals = await toPlannerMeals(db, meals, to, unconfirmedFrom(utcToday));

  return (
    <section className={`page-wide ${styles.planner}`}>
      <DueRepeats />
      <Planner meals={plannerMeals} suggestions={suggestions} priorities={priorities} {...pickers} />
    </section>
  );
}
