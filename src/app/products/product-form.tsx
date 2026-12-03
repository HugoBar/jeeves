"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { DEFAULT_UNITS, parseDefaultUnit, type DefaultUnit } from "@/core/units";
import { NAME_MAX_LENGTH } from "@/core/names";
import { parseProductFields, type IngredientUse } from "@/core/products";
import type { Product } from "@/db/products";
import { formatList, formatQuantity, t } from "@/strings";
import { groupCategoriesByKind } from "../categories/category-groups";
import type { CategoryOption } from "../categories/category-options";
import { PRODUCT_ERROR_FIELDS } from "../_helpers/field-errors";
import { FormCard } from "../_components/form-card/form-card";
import { FormBanner, formFields, LockIcon, useFieldErrors } from "../_components/form-error/form-error";
import type { ProductFormError, ProductFormState, ProductFormValues } from "./actions";
import styles from "./product-form.module.css";

type ProductFormContent = {
  categories: CategoryOption[];
  submitLabel: string;
  editing?: Pick<Product, "name" | "defaultUnit">;
  cancelHref?: string;
};

// New Product and Edit Product. A Product's Default Unit is picked when
// creating it; when `editing` a Product, the form only shows it.
export function ProductForm({
  action,
  initialValues,
  ...content
}: ProductFormContent & {
  action: (state: ProductFormState, formData: FormData) => Promise<ProductFormState>;
  initialValues: ProductFormValues;
}) {
  const [state, formAction, pending] = useActionState(action, {
    errors: [],
    values: initialValues,
  });
  return (
    <form action={formAction} className="form-cards">
      <ProductFormFields state={state} pending={pending} {...content} />
    </form>
  );
}

export function ProductFormFields({
  state,
  pending,
  categories,
  submitLabel,
  editing,
  cancelHref = "/products",
}: ProductFormContent & { state: ProductFormState; pending: boolean }) {
  const { values, errors } = state;
  const [pickedUnit, setPickedUnit] = useState(parseDefaultUnit(values.defaultUnit) ?? DEFAULT_UNITS[0]);
  const unit = editing?.defaultUnit ?? pickedUnit;
  const { invalid, messages, shownCount, watch } = useFieldErrors(
    errors,
    (error) => PRODUCT_ERROR_FIELDS[error],
    (error) => errorMessage(error, values, unit),
    { from: state, check: checkProductForm },
  );

  // The save button is below the fields, so a rejected save scrolls back up.
  // The banner shows only once a save is rejected, not for a field left wrong
  // before it, so the form doesn't move while it is being filled in.
  const rejected = state.errors.length > 0;
  const banner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.errors.length > 0) banner.current?.scrollIntoView({ block: "center" });
  }, [state]);

  return (
    <>
      {rejected && shownCount > 0 && (
        <FormBanner ref={banner}>
          {editing && errors.includes("densityInUse") ? (
            densityInUseMessage(editing, state.densityUses ?? [])
          ) : (
            <FixMessage count={shownCount} editing={editing !== undefined} />
          )}
        </FormBanner>
      )}
      <div className={styles.columns} {...watch}>
        <FormCard title={t("products.basics")}>
          <div className="form-field">
            <label>
              {t("products.name")}
              <input
                name="name"
                maxLength={NAME_MAX_LENGTH}
                defaultValue={values.name}
                placeholder={t("products.namePlaceholder")}
                autoFocus={!editing}
                {...invalid("name")}
              />
            </label>
            {messages("name")}
          </div>
          {editing ? (
            <LockedUnit unit={editing.defaultUnit} />
          ) : (
            <>
              <UnitPicker picked={pickedUnit} onPick={setPickedUnit} />
              <p className={`banner ${styles.note}`}>
                <InfoIcon />
                {t("products.stockStartsAtZero")}
              </p>
            </>
          )}
        </FormCard>
        <FormCard title={t("products.foodCategories")} hint={t("products.categoriesHint")} className={styles.categories}>
          {/* Kinds first, unlike the helper's Roles first. */}
          {groupCategoriesByKind(categories)
            .reverse()
            .map((group) => (
              <fieldset key={group.kind} className="form-field">
                <legend>{group.heading}</legend>
                <div className="chips">
                  {group.categories.map((category) => (
                    <label key={category.id} className="chip">
                      <input
                        type="checkbox"
                        name="categoryIds"
                        value={category.id}
                        defaultChecked={values.categoryIds.includes(category.id)}
                      />
                      {category.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
        </FormCard>
        <FormCard title={t("products.optional")} hint={t("products.optionalHint")}>
          <fieldset className="form-field">
            <legend>{t("products.packSize")}</legend>
            <div className={styles.packSize}>
              <input
                name="packSizeName"
                maxLength={NAME_MAX_LENGTH}
                aria-label={t("products.packSizeName")}
                defaultValue={values.packSizeName}
                placeholder={t("products.packSizeNamePlaceholder")}
                {...invalid("packSizeName")}
              />
              <span className="field-joined">
                <input
                  name="packSizeAmount"
                  aria-label={t("products.packSizeAmount")}
                  inputMode="decimal"
                  defaultValue={values.packSizeAmount}
                  placeholder={t("products.packSizeAmountPlaceholder")}
                  {...invalid("packSizeAmount")}
                />
                <span className="field-unit">{t(`unit.${unit}`)}</span>
              </span>
            </div>
            {messages("packSizeName") ?? messages("packSizeAmount") ?? (
              <p className="field-hint">{t("products.packSizeHint")}</p>
            )}
          </fieldset>
          <div className="form-field">
            <label>
              {t("products.densityDetail")}
              <span className={`field-joined ${styles.density}`}>
                <input
                  name="density"
                  inputMode="decimal"
                  defaultValue={values.density}
                  placeholder={t("products.densityPlaceholder")}
                  {...invalid("density")}
                />
                <span className="field-unit">{t("products.densityUnit")}</span>
              </span>
            </label>
            {messages("density") ?? <p className="field-hint">{t("products.densityFormHint")}</p>}
          </div>
        </FormCard>
      </div>
      <div className="form-actions">
        <Link href={cancelHref} className="button">
          {t("products.cancel")}
        </Link>
        <button type="submit" className="button-primary" disabled={pending}>
          {submitLabel}
        </button>
      </div>
    </>
  );
}

// What saving would refuse in the fields as they are now.
function checkProductForm(form: HTMLFormElement): ProductFormError[] {
  const field = formFields(form);
  const parsed = parseProductFields({
    name: field("name"),
    density: field("density"),
    packSizeName: field("packSizeName"),
    packSizeAmount: field("packSizeAmount"),
    categoryIds: [],
  });
  return parsed.ok ? [] : parsed.errors;
}

function UnitPicker({ picked, onPick }: { picked: DefaultUnit; onPick: (unit: DefaultUnit) => void }) {
  return (
    <fieldset className="form-field">
      <legend>{t("products.defaultUnit")}</legend>
      <div className={styles.unitChoices}>
        {DEFAULT_UNITS.map((unit) => (
          <label key={unit} className={styles.unitChoice}>
            <input
              type="radio"
              name="defaultUnit"
              value={unit}
              defaultChecked={unit === picked}
              onChange={() => onPick(unit)}
            />
            <strong>{t(`unit.${unit}`)}</strong>
            {t(`products.unitName.${unit}`)}
          </label>
        ))}
      </div>
      <p className="field-hint">{t("products.defaultUnitHint")}</p>
    </fieldset>
  );
}

function LockedUnit({ unit }: { unit: DefaultUnit }) {
  return (
    <div className="form-field">
      <span className="form-field-label">{t("products.defaultUnit")}</span>
      <span className="field-locked">
        <LockIcon />
        {t(`unit.${unit}`)}
      </span>
      <p className="field-hint">{t("products.defaultUnitLocked")}</p>
    </div>
  );
}

// "Fix 3 things to add this Product. They're marked in red below."
function FixMessage({ count, editing }: { count: number; editing: boolean }) {
  return count === 1 ? (
    <>
      <strong>{t(editing ? "products.fixToSaveOne" : "products.fixToAddOne")}</strong> {t("products.fixWhereOne")}
    </>
  ) : (
    <>
      <strong>{t(editing ? "products.fixToSave" : "products.fixToAdd", { count })}</strong> {t("products.fixWhere")}
    </>
  );
}

function errorMessage(error: ProductFormError, values: ProductFormValues, unit: DefaultUnit): string {
  return error === "duplicateName"
    ? t("products.error.duplicateName", { name: values.name.trim() })
    : t(`products.error.${error}`, { unit: t(`unit.${unit}`) });
}

// "Flour's Density is used by Pancakes (1 cup) and Bread (2 cup). ..." Only
// editing raises it. It names the Product as saved, not a rename being typed.
function densityInUseMessage(
  { name, defaultUnit }: NonNullable<ProductFormContent["editing"]>,
  uses: IngredientUse[],
): string {
  return t("products.error.densityInUse", {
    product: name,
    uses: formatList(
      uses.map(({ recipeName, amount, unit }) =>
        t("products.densityUse", { recipe: recipeName, quantity: formatQuantity(amount, unit) }),
      ),
    ),
    unit: t(`unit.${defaultUnit}`),
  });
}

function InfoIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 7.5v.01" />
    </svg>
  );
}
