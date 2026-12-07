import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { AMOUNT_COLUMN, roundForColumn } from "@/core/amounts";
import { productsInSlotOrder } from "@/core/confirmation";
import { sortByName } from "@/core/names";
import type { PackSize } from "@/core/products";
import {
  generateTooLarge,
  planAddByHand,
  planGenerate,
  planUntick,
  planUntickAll,
  shortfallsBetween,
  type ShoppingListSource,
  type UncertainCandidate,
} from "@/core/shopping-list";
import { restock } from "@/core/stock";
import type { DefaultUnit } from "@/core/units";
import type { Db } from "./index";
import { listPlannedMealsBefore } from "./meals";
import { toPackSize } from "./products";
import { loadMealSlots, loadStockProjection } from "./projected-stock";
import { products, shoppingListItems } from "./schema";
import { applyMovement, StockLimitError } from "./stock-movements";

export interface ShoppingListItem {
  id: string;
  // In the Product's Default Unit; null for an item added by hand without one.
  quantity: number | null;
  source: ShoppingListSource;
  // Bought. Never changes Stock.
  ticked: boolean;
  product: { id: string; name: string; defaultUnit: DefaultUnit; packSize: PackSize | null };
}

// What the core planners read of each item.
const listedItem = {
  id: shoppingListItems.id,
  productId: shoppingListItems.productId,
  quantity: shoppingListItems.quantity,
  ticked: shoppingListItems.ticked,
  source: shoppingListItems.source,
};

// The one current Shopping List, by Product name.
export async function listShoppingList(db: Db): Promise<ShoppingListItem[]> {
  const rows = await db
    .select({
      id: shoppingListItems.id,
      quantity: shoppingListItems.quantity,
      source: shoppingListItems.source,
      ticked: shoppingListItems.ticked,
      productId: products.id,
      name: products.name,
      defaultUnit: products.defaultUnit,
      packSizeName: products.packSizeName,
      packSizeAmount: products.packSizeAmount,
    })
    .from(shoppingListItems)
    .innerJoin(products, eq(shoppingListItems.productId, products.id));
  return sortByName(rows).map((row) => ({
    id: row.id,
    quantity: row.quantity,
    source: row.source,
    ticked: row.ticked,
    product: {
      id: row.productId,
      name: row.name,
      defaultUnit: row.defaultUnit,
      packSize: toPackSize(row),
    },
  }));
}

// Generate: keeps items from Shortfalls in step with what the Meals from
// `from` to `to` are short of (spec "Shopping List"), raising, lowering and
// removing them, raises items added by hand, and never touches a ticked one.
// The list is locked meanwhile, so two at once can't both add the same
// Product. Refused, writing nothing, when an item would go past what it
// holds, naming those Products. `oldest` is the first day a Meal is still
// asked about (loadStockProjection).
export async function generateShoppingList(
  db: Db,
  from: string,
  to: string,
  oldest: string,
): Promise<{ ok: true } | { ok: false; tooLarge: string[] }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`lock table ${shoppingListItems} in exclusive mode`);
    const { meals, products } = await loadStockProjection(tx, to, oldest);
    const items = await tx
      .select(listedItem)
      .from(shoppingListItems);
    const plan = planGenerate(shortfallsBetween(meals, products, from, to), items, products);
    const tooLarge = generateTooLarge(plan, items);
    if (tooLarge.length > 0) return { ok: false, tooLarge: tooLarge.map((id) => products.get(id)!.name) } as const;
    if (plan.add.length > 0) {
      await tx.insert(shoppingListItems).values(plan.add.map((item) => ({ ...item, source: "shortfall" as const })));
    }
    for (const { id, quantity } of plan.set) {
      await tx.update(shoppingListItems).set({ quantity }).where(eq(shoppingListItems.id, id));
    }
    if (plan.remove.length > 0) await tx.delete(shoppingListItems).where(inArray(shoppingListItems.id, plan.remove));
    return { ok: true } as const;
  });
}

// Adds one pack of a Product by hand (spec "Shopping List"): to its unticked
// item, or on a new one. `itemId` is the item added or changed, which counts
// as added by hand. A Product Archived or gone meanwhile is unavailable. The
// list is locked meanwhile, like Generate, so the Product never gets two
// unticked items. A pack that would take its item past what it holds is
// refused, changing nothing.
export async function addProductByHand(
  db: Db,
  productId: string,
): Promise<{ ok: true; itemId: string } | { ok: false; error: "unavailable" | "tooLarge" }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`lock table ${shoppingListItems} in exclusive mode`);
    const [product] = await tx
      .select({ packSizeName: products.packSizeName, packSizeAmount: products.packSizeAmount })
      .from(products)
      .where(and(eq(products.id, productId), isNull(products.archivedAt)));
    if (!product) return { ok: false, error: "unavailable" } as const;
    const items = await tx
      .select(listedItem)
      .from(shoppingListItems)
      .where(eq(shoppingListItems.productId, productId));
    const plan = planAddByHand(toPackSize(product)?.amount ?? null, items);
    if (plan.kind === "tooLarge") return { ok: false, error: "tooLarge" } as const;
    if (plan.kind !== "add") {
      const quantity = plan.kind === "raise" ? { quantity: plan.quantity } : {};
      await tx
        .update(shoppingListItems)
        .set({ ...quantity, source: "manual" })
        .where(eq(shoppingListItems.id, plan.id));
      return { ok: true, itemId: plan.id } as const;
    }
    const [added] = await tx
      .insert(shoppingListItems)
      .values({ productId, quantity: plan.quantity, source: "manual" })
      .returning({ id: shoppingListItems.id });
    return { ok: true, itemId: added!.id } as const;
  });
}

// Sets an unticked item's amount by hand (spec "Shopping List"), in its
// Product's Default Unit; false, changing nothing, for an item ticked or gone
// meanwhile, as what was bought is entered at Restock. Part of it was then
// chosen, so it counts as added by hand. Removing it is ✕'s job, so an
// amount of 0 or below is a mistake.
export async function setShoppingListItemQuantity(db: Db, id: string, quantity: number): Promise<boolean> {
  if (!(quantity > 0)) throw new Error("A Shopping List amount must be above 0");
  const set = await db
    .update(shoppingListItems)
    .set({ quantity: roundForColumn(quantity, AMOUNT_COLUMN), source: "manual" })
    .where(and(eq(shoppingListItems.id, id), eq(shoppingListItems.ticked, false)))
    .returning({ id: shoppingListItems.id });
  return set.length > 0;
}

// The amount of an item's Pack Size, null without one, which a typed amount
// is read with; null for an item gone.
export async function shoppingListItemPackAmount(db: Db, id: string): Promise<{ packAmount: number | null } | null> {
  const [row] = await db
    .select({ packSizeName: products.packSizeName, packSizeAmount: products.packSizeAmount })
    .from(shoppingListItems)
    .innerJoin(products, eq(shoppingListItems.productId, products.id))
    .where(eq(shoppingListItems.id, id));
  return row ? { packAmount: toPackSize(row)?.amount ?? null } : null;
}

// Takes an item off the list. Stock doesn't change, and Generate adds it back
// if its Product is still short. Gone already is fine: it is off the list.
export async function removeShoppingListItem(db: Db, id: string): Promise<void> {
  await db.delete(shoppingListItems).where(eq(shoppingListItems.id, id));
}

// Ticks an item as bought, or unticks it. Neither changes Stock. Unticked
// beside its Product's unticked item, it adds its amount to that one, which
// counts as added by hand if either was, and goes, as a Product has one
// unticked item at most. The list is locked meanwhile, like Generate. Gone
// already is fine: there is nothing to tick. False, changing nothing, when
// the two would add up past what an item holds.
export async function setShoppingListItemTicked(db: Db, id: string, ticked: boolean): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`lock table ${shoppingListItems} in exclusive mode`);
    const [item] = await tx
      .select({ productId: shoppingListItems.productId })
      .from(shoppingListItems)
      .where(eq(shoppingListItems.id, id));
    if (!item) return true;
    if (ticked) {
      await tx.update(shoppingListItems).set({ ticked }).where(eq(shoppingListItems.id, id));
      return true;
    }
    const items = await tx
      .select(listedItem)
      .from(shoppingListItems)
      .where(eq(shoppingListItems.productId, item.productId));
    const plan = planUntick(id, items);
    if (plan.kind === "tooLarge") return false;
    if (plan.kind === "untick") {
      await tx.update(shoppingListItems).set({ ticked }).where(eq(shoppingListItems.id, id));
      return true;
    }
    await tx.delete(shoppingListItems).where(eq(shoppingListItems.id, id));
    await tx
      .update(shoppingListItems)
      .set({ quantity: plan.quantity, source: plan.source })
      .where(eq(shoppingListItems.id, plan.into));
    return true;
  });
}

// Ticks every item, or unticks every item. Neither changes Stock. Unticked,
// a Product's items are added into one, as unticking one does, added by hand
// if any was. The list is locked meanwhile, like Generate. False, changing
// nothing, when a Product's items would add up past what an item holds.
export async function setAllShoppingListItemsTicked(db: Db, ticked: boolean): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`lock table ${shoppingListItems} in exclusive mode`);
    if (ticked) {
      await tx.update(shoppingListItems).set({ ticked });
      return true;
    }
    const items = await tx
      .select(listedItem)
      .from(shoppingListItems);
    const plan = planUntickAll(items);
    if (!plan) return false;
    // The items that go first, so no Product has two unticked items meanwhile.
    if (plan.remove.length > 0) await tx.delete(shoppingListItems).where(inArray(shoppingListItems.id, plan.remove));
    for (const { id, quantity, source } of plan.keep) {
      await tx.update(shoppingListItems).set({ ticked, quantity, source }).where(eq(shoppingListItems.id, id));
    }
    return true;
  });
}

// "Restock ticked items" (spec "Shopping List"): one Restock per item, of the
// amount bought, in its Product's Default Unit, and the item leaves the list;
// all or none. Two items of one Product are two Restocks. An item gone or
// unticked meanwhile is left as it is, so pressing twice restocks once. The
// list is locked meanwhile, like Generate. Returns the item whose Restock
// would leave more Stock than its Product holds, with nothing written; null
// once restocked.
export async function restockTickedItems(
  db: Db,
  bought: readonly { id: string; quantity: number }[],
): Promise<string | null> {
  if (bought.length === 0) return null;
  let restocking: string | null = null;
  try {
    await restockTickedItemsOrThrow(db, bought, (id) => (restocking = id));
    return null;
  } catch (error) {
    if (error instanceof StockLimitError) return restocking;
    throw error;
  }
}

async function restockTickedItemsOrThrow(
  db: Db,
  bought: readonly { id: string; quantity: number }[],
  onItem: (id: string) => void,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`lock table ${shoppingListItems} in exclusive mode`);
    const items = await tx
      .select({ id: shoppingListItems.id, productId: shoppingListItems.productId })
      .from(shoppingListItems)
      .where(and(inArray(shoppingListItems.id, bought.map(({ id }) => id)), eq(shoppingListItems.ticked, true)));
    // In the order sent, so a refusal names the item that went past. An item
    // sent twice is restocked once.
    const done = new Set<string>();
    for (const { id, quantity } of bought) {
      const item = items.find((ticked) => ticked.id === id);
      if (!item || done.has(id)) continue;
      done.add(id);
      onItem(id);
      await applyMovement(tx, item.productId, "restock", (current) => restock(current, quantity));
    }
    if (items.length > 0) await tx.delete(shoppingListItems).where(inArray(shoppingListItems.id, items.map(({ id }) => id)));
  });
}

// Every Meal that could be Unconfirmed for any viewer, Planned and before
// `before`, with the Products its slots use, for core's stockUncertainty.
// Calculated repeats from `oldest` count too, using none
// (listPlannedMealsBefore).
export async function listUncertainCandidates(db: Db, before: string, oldest: string): Promise<UncertainCandidate[]> {
  const planned = await listPlannedMealsBefore(db, before, oldest);
  const { slotsByMeal } = await loadMealSlots(db, planned.map((meal) => meal.id));
  return planned.map(({ id, status, date, untracked }) => ({
    status,
    date,
    untracked,
    productIds: productsInSlotOrder(slotsByMeal.get(id)!),
  }));
}
