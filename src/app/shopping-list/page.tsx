import { connection } from "next/server";
import { sortByName } from "@/core/names";
import { plannerRange, unconfirmedBefore, viewersOldestUnconfirmed } from "@/core/planner";
import { datedShortfalls, datedUnknowns } from "@/core/shopping-list";
import { getDb } from "@/db";
import { listActiveProducts } from "@/db/products";
import { loadStockProjection } from "@/db/projected-stock";
import { listShoppingList, listUncertainCandidates } from "@/db/shopping-list";
import { ShoppingList } from "./shopping-list";

export default async function ShoppingListPage() {
  // Read from the database on every request, never at build time.
  await connection();
  const db = getDb();
  // Which Meals are Unconfirmed, and which two weeks the Planner covers,
  // depend on the viewer's date, known only in the browser, so this loads
  // every Meal any viewer could see as Unconfirmed, and the Shortfalls of
  // every day any viewer's two weeks could hold. Which Meals still take
  // Stock depends on it too, so the Shortfalls are worked out from each
  // first day a viewer could still be asked about.
  const utcToday = new Date().toISOString().slice(0, 10);
  const oldests = viewersOldestUnconfirmed(utcToday);
  const [items, products, candidates, projection] = await Promise.all([
    listShoppingList(db),
    listActiveProducts(db),
    listUncertainCandidates(db, oldests[0]!, unconfirmedBefore(utcToday)),
    loadStockProjection(db, oldests[0]!, plannerRange(utcToday).to),
  ]);
  const needs = oldests.map((oldest) => {
    const meals = projection.meals.filter((meal) => meal.date >= oldest);
    return {
      oldest,
      value: { shortfalls: datedShortfalls(meals, projection.products), unknownNeeds: datedUnknowns(meals, projection.products) },
    };
  });
  // Only what the add field shows: Archived Products never do.
  const addable = sortByName(products).map(({ id, name, defaultUnit, packSize, stock }) => ({
    id,
    name,
    defaultUnit,
    packSize,
    stock,
  }));
  return (
    <ShoppingList
      items={items}
      products={addable}
      candidates={candidates}
      needs={needs}
      shortfallProducts={[...projection.products].map(([id, { name, defaultUnit }]) => ({ id, name, defaultUnit }))}
    />
  );
}
