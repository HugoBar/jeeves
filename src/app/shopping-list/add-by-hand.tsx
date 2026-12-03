"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { matchesName } from "@/core/names";
import type { PackSize } from "@/core/products";
import {
  generatePresets,
  packsCovering,
  planAddByHand,
  runningLow,
  type DatedShortfall,
  type RunningLowReason,
} from "@/core/shopping-list";
import type { DefaultUnit } from "@/core/units";
import type { ShoppingListItem } from "@/db/shopping-list";
import { formatAddPackSize, formatMealDate, formatPacks, formatQuantity, t } from "@/strings";
import { SearchBox } from "../_components/search-box/search-box";
import { addProductByHandAction } from "./actions";
import styles from "./add-by-hand.module.css";

// A non-Archived Product, as the add field shows it.
export interface HandAddProduct {
  id: string;
  name: string;
  defaultUnit: DefaultUnit;
  packSize: PackSize | null;
  // In its Default Unit.
  stock: number;
}

// How many Products show, A to Z, before anything is typed.
const SHOWN_BEFORE_TYPING = 5;

// "Add a Product by hand", at the top of the list. Tapping it opens it, with
// Running low first and the other Products A to Z under it, or with the
// Products whose name matches what is typed. Adding keeps it open for the
// next Product; `onAdded` gets the item added or changed. `products` are A to
// Z. `shortfalls` are each day's Shortfalls, as the Planner works them out;
// Running low takes those in the Planner's two weeks on `today`, the viewer's
// date, and waits for it.
export function AddByHand({
  products,
  items,
  shortfalls,
  today,
  onAdded,
}: {
  products: HandAddProduct[];
  items: ShoppingListItem[];
  shortfalls: DatedShortfall[];
  today: string | null;
  onAdded: (itemId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [showAll, setShowAll] = useState(false);
  const close = () => {
    setOpen(false);
    setTyped("");
    setShowAll(false);
  };
  const searching = typed.trim() !== "";
  const low =
    searching || !today
      ? []
      : runningLow(products, shortfalls, new Set(items.map((item) => item.product.id)), generatePresets(today).both);
  const lowIds = new Set(low.map((each) => each.productId));
  const matching = searching
    ? products.filter((product) => matchesName(product.name, typed))
    : products.filter((product) => !lowIds.has(product.id));
  const shown = searching || showAll ? matching : matching.slice(0, SHOWN_BEFORE_TYPING);
  const byId = new Map(products.map((product) => [product.id, product]));
  return (
    <div className={styles.handAdd}>
      <div className={styles.handAddField}>
        <SearchBox
          label={t("shopping.addByHand")}
          value={typed}
          onChange={setTyped}
          onFocus={() => setOpen(true)}
          active={open}
        />
        {open && (
          <button type="button" className={styles.handAddCancel} onClick={close}>
            {t("sheet.cancel")}
          </button>
        )}
      </div>
      {open && (
        <div className={styles.handAddPanel}>
          {low.length > 0 && (
            <div className={styles.handAddLow}>
              <p className={styles.handAddHeading}>
                <strong>{t("shopping.runningLow")}</strong> <span>{t("shopping.runningLowNote")}</span>
              </p>
              <ul className={styles.handAddOptions}>
                {low.map(({ productId, reason }) => {
                  const product = byId.get(productId)!;
                  return (
                    <HandAddOption
                      key={productId}
                      product={product}
                      status={lowStatus(reason, product)}
                      onAdded={onAdded}
                    />
                  );
                })}
              </ul>
            </div>
          )}
          {shown.length > 0 && (
            <div className={styles.handAddOthers}>
              {low.length > 0 && <p className={styles.handAddHeading}>{t("shopping.allOtherProducts")}</p>}
              <ul className={styles.handAddOptions}>
                {shown.map((product) => (
                  <HandAddOption
                    key={product.id}
                    product={product}
                    status={handAddStatus(product, items)}
                    full={handAddPlan(product, items).kind === "tooLarge"}
                    onAdded={onAdded}
                  />
                ))}
                {shown.length < matching.length && (
                  <li>
                    <button type="button" className={styles.handAddShowAll} onClick={() => setShowAll(true)}>
                      {t("shopping.addShowAll", { count: matching.length })}
                    </button>
                  </li>
                )}
              </ul>
            </div>
          )}
          {shown.length === 0 && low.length === 0 && <p className={styles.handAddNone}>{t("shopping.addNoMatch")}</p>}
          <p className={styles.handAddNote}>
            {t("shopping.addNoPackNote")} <Link href="/products/new">{t("shopping.addInStock")}</Link>
          </p>
        </div>
      )}
    </div>
  );
}

// One Product to add: its name, `status`, what adding does or why it is
// running low, and a button saying what it adds, "+ 1 box", or "+ Add"
// without a Pack Size. `full`: its item can't hold another pack, so the
// button is off.
function HandAddOption({
  product,
  status,
  full = false,
  onAdded,
}: {
  product: HandAddProduct;
  status: string;
  full?: boolean;
  onAdded: (itemId: string) => void;
}) {
  const [adding, startAdding] = useTransition();
  const { name, packSize } = product;
  const pack = packSize ? formatPacks(1, packSize.name) : null;
  const add = () =>
    startAdding(async () => {
      const itemId = await addProductByHandAction(product.id);
      if (itemId) onAdded(itemId);
    });
  return (
    <li className={styles.handAddOption}>
      <span className={styles.handAddName}>{name}</span>
      <span className={styles.handAddStatus}>{status}</span>
      <button
        type="button"
        className={`button-soft button-add ${styles.handAddButton}`}
        aria-label={pack ? t("shopping.addPackOf", { packs: pack, name }) : t("shopping.addName", { name })}
        disabled={adding || full}
        onClick={add}
      >
        {pack ?? t("shopping.addPlain")}
      </button>
    </li>
  );
}

// What adding the Product does, as planAddByHand works it out: adds to its
// unticked item, leaves it as it is, or goes on a new line beside ticked
// ones. Not on the list, its Pack Size.
function handAddStatus(product: HandAddProduct, items: ShoppingListItem[]): string {
  const { id, defaultUnit, packSize } = product;
  const own = items.filter((item) => item.product.id === id);
  const plan = handAddPlan(product, items);
  if (plan.kind === "keep") return t("shopping.addStays");
  if (plan.kind === "tooLarge") return t("shopping.addFull");
  if (plan.kind === "raise") {
    const { quantity } = own.find((item) => item.id === plan.id)!;
    if (quantity === null || !packSize) return t("shopping.addAddsToIt");
    return t("shopping.addAddsTo", { packs: formatPacks(packsCovering(quantity, packSize.amount), packSize.name) });
  }
  if (own.length > 0) return t("shopping.addTicked");
  return packSize ? formatAddPackSize(packSize, defaultUnit) : t("shopping.addNoPackSize");
}

// What adding the Product by hand would change, as the server works it out.
function handAddPlan({ id, packSize }: HandAddProduct, items: ShoppingListItem[]) {
  const own = items.filter((item) => item.product.id === id);
  return planAddByHand(packSize?.amount ?? null, own.map((item) => ({ ...item, productId: id })));
}

// Why a Product is running low: "0 g in Stock", or "Short 4 pc on Tue 3 Nov".
function lowStatus(reason: RunningLowReason, { stock, defaultUnit }: HandAddProduct): string {
  if (reason.kind === "outOfStock") return t("shopping.lowOutOfStock", { quantity: formatQuantity(stock, defaultUnit) });
  return t("shopping.lowShort", {
    quantity: formatQuantity(reason.amount, defaultUnit),
    date: formatMealDate(reason.date),
  });
}
