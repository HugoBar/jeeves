import Link from "next/link";
import { STOCK_HISTORY_PAGE_SIZE } from "@/core/stock";
import type { DefaultUnit } from "@/core/units";
import type { RemoveOutcome } from "@/db/archive";
import type { Product } from "@/db/products";
import type { StockMovement } from "@/db/stock-movements";
import { formatDelta, formatMovementMeal, formatPackSize, formatQuantity, t } from "@/strings";
import type { CategoryOption } from "../categories/category-options";
import { FoodCategoryPill } from "../_components/food-category-pill/food-category-pill";
import { BackLink } from "../_components/list-row/list-row";
import { LocalDate } from "../_components/local-date/local-date";
import { RemoveCard } from "../_components/remove-card/remove-card";
import { originLink, productHref, type ProductOrigin } from "./origin";
import styles from "./product-view.module.css";
import { StockActions, type StockActionRunners } from "./stock-action-sheet";

// A Product: its Stock, the Restock, Discard and Correction sheet, its Details,
// its Stock Movement history and Remove. Pills follow the order of
// `categories`, which also holds their labels. `movements` run newest first:
// the `rows` asked for, and `hasOlder` says if there are more. `removeOutcome`
// is what Remove would do. `from` is the page it was opened from, which its
// back link returns to.
export function ProductView({
  product,
  categories,
  movements,
  rows,
  hasOlder,
  removeOutcome,
  actions,
  from = "stock",
}: {
  product: Product;
  categories: CategoryOption[];
  movements: StockMovement[];
  rows: number;
  hasOlder: boolean;
  removeOutcome: RemoveOutcome;
  actions: StockActionRunners & { remove: () => Promise<void> };
  from?: ProductOrigin;
}) {
  const back = originLink(from);
  const productCategories = categories.filter((category) => product.categoryIds.includes(category.id));
  return (
    <section className="page-wide">
      <BackLink href={back.href}>{back.label}</BackLink>
      <div className={styles.heading}>
        <h1>{product.name}</h1>
        <Link href={productHref(product.id, from, { edit: true })} className="button">
          <span className="phone-only">{t("products.edit")}</span>
          <span className="desktop-only">{t("products.editProduct")}</span>
        </Link>
        {productCategories.length > 0 && (
          <span className="pills">
            {productCategories.map((category) => (
              <FoodCategoryPill key={category.id} label={category.label} />
            ))}
          </span>
        )}
      </div>
      <div className={styles.columns}>
        <div className={styles.column}>
          <StockCard product={product} lastMovement={movements[0]} actions={actions} />
          <StockHistory
            productId={product.id}
            from={from}
            unit={product.defaultUnit}
            movements={movements}
            rows={rows}
            hasOlder={hasOlder}
          />
        </div>
        <div className={styles.column}>
          <ProductDetails product={product} />
          <RemoveCard
            className={styles.remove}
            name={product.name}
            outcome={removeOutcome}
            inUse={t("products.removeInUse", { name: product.name })}
            archiveEffects={[
              { tone: "gone", text: t("products.archiveLeaves") },
              { tone: "kept", text: t("products.archiveRecipes") },
              { tone: "warn", text: t("products.archiveMeals") },
              { tone: "kept", text: t("products.archiveHistory") },
            ]}
            action={actions.remove}
          />
        </div>
      </div>
    </section>
  );
}

function StockCard({
  product,
  lastMovement,
  actions,
}: {
  product: Product;
  lastMovement: StockMovement | undefined;
  actions: StockActionRunners;
}) {
  return (
    <div className={`card ${styles.stockCard}`}>
      <div className={styles.summary}>
        <span className="eyebrow">{t("products.stock")}</span>
        <strong className={styles.amount}>{formatQuantity(product.stock, product.defaultUnit)}</strong>
        {lastMovement && <LastChange movement={lastMovement} />}
        {product.stockSuspect && (
          <>
            <span className="flag">{t("stock.suspect")}</span>
            <p>{t("products.stockSuspect")}</p>
          </>
        )}
      </div>
      <StockActions product={product} actions={actions} />
    </div>
  );
}

// The date comes from the browser, so it sits between the sentence's two parts.
function LastChange({ movement }: { movement: StockMovement }) {
  const [before, after] = t("products.lastChange", { type: t(`stockMovement.${movement.type}`) }).split("{date}");
  return (
    <p className={styles.lastChange}>
      {before}
      <LocalDate value={movement.createdAt} />
      {after}
    </p>
  );
}

function ProductDetails({ product }: { product: Product }) {
  const { defaultUnit, packSize, density } = product;
  return (
    <div className={`card ${styles.detailsCard}`}>
      <h2 className="card-heading">{t("products.details")}</h2>
      <dl className={styles.details}>
        <Detail label={t("products.defaultUnit")} help={t("products.defaultUnitHelp")} value={t(`unit.${defaultUnit}`)} />
        <Detail
          label={t("products.packSize")}
          help={t("products.packSizeHelp")}
          value={packSize && formatPackSize(packSize, defaultUnit)}
        />
        <Detail
          label={t("products.densityDetail")}
          help={t("products.densityHelp")}
          value={density === null ? null : t("products.densityValue", { density })}
        />
      </dl>
    </div>
  );
}

function Detail({ label, help, value }: { label: string; help: string; value: string | null }) {
  return (
    <div>
      <dt>
        {label}
        <span>{help}</span>
      </dt>
      {value === null ? <dd className={styles.unset}>{t("products.notSet")}</dd> : <dd>{value}</dd>}
    </div>
  );
}

// "Show older" asks the server for more of the newest rows, instead of adding
// to the ones on screen, so a Stock Movement made meanwhile leaves no gap.
function StockHistory({
  productId,
  from,
  unit,
  movements,
  rows,
  hasOlder,
}: {
  productId: string;
  from: ProductOrigin;
  unit: DefaultUnit;
  movements: StockMovement[];
  rows: number;
  hasOlder: boolean;
}) {
  return (
    <div className={`card ${styles.historyCard}`}>
      <div className="card-heading">
        <h2>{t("products.history")}</h2>
        <p>{t("products.historyHint")}</p>
      </div>
      {movements.length === 0 ? (
        <p className={styles.empty}>{t("products.historyEmpty")}</p>
      ) : (
        <>
          <ul className={styles.history}>
            {movements.map((movement) => (
              <li key={movement.id} className="list-row">
                <span className={`${styles.tile} ${styles[movement.type]}`} />
                <span className="list-row-text">
                  <span className="list-row-title">
                    {movementTitle(movement, unit)}
                  </span>
                  <span className="list-row-meta">
                    <LocalDate value={movement.createdAt} />
                    {movement.meal &&
                      ` ${t("stockMovement.mealAfterDate", { meal: formatMovementMeal(movement.meal) })}`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {hasOlder && (
            <Link
              href={productHref(productId, from, { rows: rows + STOCK_HISTORY_PAGE_SIZE })}
              className={styles.older}
              replace
              scroll={false}
            >
              {t("products.historyOlder")}
            </Link>
          )}
        </>
      )}
    </div>
  );
}

// A Correction sets Stock, so it reads as what Stock became, not by how much.
// A Confirmation or Discard that took nothing because Stock was already 0,
// and a Reopen that added nothing back, say so instead of "0 g".
function movementTitle(movement: StockMovement, unit: DefaultUnit): string {
  const type = t(`stockMovement.${movement.type}`);
  if (movement.type === "correction") {
    return t("stockMovement.amount", {
      type,
      amount: t("stockMovement.correctedTo", { quantity: formatQuantity(movement.resultingQuantity, unit) }),
    });
  }
  if (movement.delta === 0) {
    if (movement.type === "reopen") return t("stockMovement.nothingAddedBack", { type });
    const tookFromZero = movement.type === "confirmation" || movement.type === "discard";
    if (tookFromZero && movement.resultingQuantity === 0) return t("stockMovement.nothingTaken", { type });
  }
  return t("stockMovement.amount", { type, amount: formatDelta(movement.delta, unit) });
}
