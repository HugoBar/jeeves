"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  parseMealChanges,
  slotFoodValue,
  type MealFieldError,
  type MealSlotCategoryError,
  type MealSlotChangeError,
  type NewMealSlotError,
  type NewMealSlotInput,
  type NewMealSlotRowError,
} from "@/core/meals";
import { WEEKDAYS } from "@/core/meal-series";
import { NAME_MAX_LENGTH } from "@/core/names";
import type { Week } from "@/core/planner";
import { moveSlot, type SlotMove } from "@/core/slot-order";
import { formatMealDate, t, weekdayName } from "@/strings";
import { FORM_LEVEL, MEAL_ERROR_FIELDS } from "../../../_helpers/field-errors";
import { FormCard } from "../../../_components/form-card/form-card";
import { FormBanner, FormError, formFields, LockIcon, useFieldErrors } from "../../../_components/form-error/form-error";
import { useViewerNow, viewerToday } from "../../../_helpers/viewer-clock";
import type { PickerOption, PlannerMeal, PlannerMealSlot, PlannerSlotFood, SlotFoods, SlotPickers } from "../meal-card/meal-card";
import { StatusIcon } from "../meal-status/meal-status";
import type { PortionsPlace } from "../portions-shortfall/portions-shortfall";
import { ChevronIcon } from "../slot-picker/slot-picker";
import { SlotSummary } from "../slot-row/slot-row";
import slotStyles from "../slot-row/slot-row.module.css";
import styles from "./meal-form.module.css";

// React resets a form after every submit, putting each field back to the value
// it mounted with. Counting submits gives the fields a new key each time, so
// they remount with what was sent and the reset keeps it.
export type Submitted<State> = State & { submits: number };

// The Meal form's added slots, each sent under these same names in the order
// shown. createMealAction reads them.
const MEAL_FORM_SLOT_FIELDS = { food: "slotFood", amount: "slotAmount", slotCategoryId: "slotCategoryId" };

// A slot on the Meal form, as its row shows it: its Slot Category and what it
// holds, which is empty if it was copied from a Meal Template or its Recipe or
// Product is no longer offered. A copied one may keep an Archived Slot
// Category, one of `archivedCategories`. It isn't saved yet, so it has no
// warnings.
export function draftSlot(
  key: string,
  input: NewMealSlotInput,
  { slotFoods, slotCategories }: SlotPickers,
  archivedCategories: PickerOption[],
): PlannerMealSlot {
  const category = slotCategories.find((option) => option.id === input.slotCategoryId);
  const archived = category ? undefined : archivedCategories.find((option) => option.id === input.slotCategoryId);
  return {
    id: key,
    slotCategoryId: input.slotCategoryId,
    slotCategoryLabel: (category ?? archived)?.label ?? "",
    slotCategoryArchived: archived !== undefined,
    food: draftFood(input, slotFoods),
    warnings: null,
  };
}

function draftFood(input: NewMealSlotInput, slotFoods: SlotFoods): PlannerSlotFood {
  const amount = Number(input.amount);
  const recipe = slotFoods.recipes.find((option) => slotFoodValue("recipe", option.id) === input.food);
  if (recipe) return { content: "recipe", id: recipe.id, label: recipe.label, portions: amount, archived: false };
  const product = slotFoods.products.find((option) => slotFoodValue("product", option.id) === input.food);
  if (product) {
    const { id, label, defaultUnit } = product;
    return { content: "product", id, label, quantity: amount, defaultUnit, archived: false };
  }
  return { content: "empty" };
}

// "Slot 2 (Rice): Enter a quantity above 0.", or without the food when it is
// no longer offered.
function slotErrorMessage(row: number, food: PlannerSlotFood, error: NewMealSlotError | MealSlotCategoryError): string {
  const reason = t(`planner.error.${error}`);
  return "label" in food
    ? t("planner.error.slot", { row, food: food.label, reason })
    : t("planner.error.slotNoFood", { row, reason });
}

// A slot on the Meal form, with the key its row keeps when others are
// removed, and why it was refused, if it was.
type FormSlot = { key: number; input: NewMealSlotInput; error?: NewMealSlotError };

// New Meal's Slots card: the empty slots copied from a Meal Template, with
// no food, and the ones added here. Each can be removed with ×, and is sent
// with the form in the order shown, under the same three names. `errors`
// count rows from 1, and each shows under its slot. Mounted again on every
// submit, so it starts from `initial`, what was sent. `hint` says where the
// slots came from. Add slot calls `onAddSlot` with what takes the slot once
// it is picked, as the panel shows the picking steps in the card's place,
// and where it goes: after these slots, in the Meal as the form stands.
export function NewMealSlotsCard({
  pickers,
  archivedCategories = [],
  initial = [],
  errors = [],
  hint = t("planner.slotsHint"),
  onAddSlot,
}: {
  pickers: SlotPickers;
  archivedCategories?: PickerOption[];
  initial?: NewMealSlotInput[];
  errors?: NewMealSlotRowError[];
  hint?: string;
  onAddSlot: (add: (slot: NewMealSlotInput) => void, at: NewMealPlace) => void;
}) {
  const [slots, setSlots] = useState<FormSlot[]>(() =>
    initial.map((input, index) => ({
      key: index,
      input,
      error: errors.find((error) => error.row === index + 1)?.code,
    })),
  );
  const nextKey = useRef(initial.length);
  const names = MEAL_FORM_SLOT_FIELDS;
  const { list, focusAfterMove } = useMoveFocus(slots.map((slot) => String(slot.key)));

  return (
    <FormCard title={t("planner.slots")} hint={hint}>
      {slots.length > 0 && (
        <ol ref={list} className={slotStyles.slotList}>
          {slots.map(({ key, input, error }, index) => {
            const slot = draftSlot(String(key), input, pickers, archivedCategories);
            const empty = slot.food.content === "empty" && !input.food;
            return (
              <li
                key={key}
                className={`${slotStyles.slotRow}${empty ? ` ${slotStyles.slotRowDashed}` : ""} ${slotStyles.mealFormSlot} ${slotStyles.mealFormSlotRemovable}`}
              >
                <div className={slotStyles.slotRowMain}>
                  <SlotSummary slot={slot} showAmount chevron={false} />
                  {/* On the food's line, as the design has it: ▲ ▼ × take the top.
                      An empty slot has nothing to pick on the form yet. */}
                  {!empty && <ChevronIcon />}
                </div>
                <SlotTools
                  slotKey={String(key)}
                  category={slot.slotCategoryLabel}
                  index={index}
                  count={slots.length}
                  onMove={(offset) => {
                    focusAfterMove(String(key), index + offset);
                    setSlots(moveSlot(slots, index, offset));
                  }}
                >
                  <RemoveFormSlot
                    category={slot.slotCategoryLabel}
                    onRemove={() => setSlots(slots.filter((slot) => slot.key !== key))}
                  />
                </SlotTools>
                <input type="hidden" name={names.food} value={input.food} />
                <input type="hidden" name={names.amount} value={input.amount} />
                <input type="hidden" name={names.slotCategoryId} value={input.slotCategoryId} />
                {error && <FormError>{slotErrorMessage(index + 1, slot.food, error)}</FormError>}
              </li>
            );
          })}
        </ol>
      )}
      <AddFormSlot
        onAdd={(form) =>
          onAddSlot(
            (input) => {
              const key = nextKey.current++;
              setSlots((shown) => [...shown, { key, input }]);
            },
            {
              ...newMealFormFields(form),
              slotsBefore: slots.map(({ key, input }) => draftSlot(String(key), input, pickers, archivedCategories)),
            },
          )
        }
      />
    </FormCard>
  );
}

// Where a slot added on New Meal goes: the new Meal as its form stands.
export type NewMealPlace = Omit<PortionsPlace, "mealId" | "date">;

// New Meal's Meal Type, hour and Untracked as they stand on `form`.
function newMealFormFields(form: HTMLFormElement | null): Omit<NewMealPlace, "slotsBefore"> {
  const data = form ? new FormData(form) : new FormData();
  const mealTypeId = data.get("mealTypeId");
  return {
    mealTypeId: typeof mealTypeId === "string" ? mealTypeId : undefined,
    hour: String(data.get("hour") ?? ""),
    untracked: data.get("untracked") === "on",
  };
}

// "+ Add slot" at the foot of a Meal form's Slots card. `onAdd` is given
// the form it is on.
function AddFormSlot({ onAdd }: { onAdd: (form: HTMLFormElement | null) => void }) {
  return (
    <button type="button" className={styles.mealFormAddSlot} onClick={(event) => onAdd(event.currentTarget.form)}>
      <span className={styles.mealFormAddSlotIcon}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </span>
      {t("planner.newMeal.addSlot")}
    </button>
  );
}

// The x on a slot added on a Meal form, named for its Slot Category.
function RemoveFormSlot({ category, onRemove }: { category: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      className={slotStyles.mealFormSlotRemove}
      aria-label={t("planner.newMeal.removeSlot", { category })}
      onClick={onRemove}
    >
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  );
}

// ▲ and ▼ at the top right of a slot on the Meal form, named for its Slot
// Category, then `children`: New Meal's ×. The first slot's ▲ and the last
// slot's ▼ are disabled.
function SlotTools({
  slotKey,
  category,
  index,
  count,
  onMove,
  children,
}: {
  slotKey: string;
  category: string;
  index: number;
  count: number;
  onMove: (offset: SlotMove) => void;
  children?: ReactNode;
}) {
  return (
    <div className={slotStyles.mealFormSlotTools}>
      <button
        type="button"
        data-move={`${slotKey}:-1`}
        aria-label={t("planner.moveSlotUp", { category })}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 5l9 14H3z" />
        </svg>
      </button>
      <button
        type="button"
        data-move={`${slotKey}:1`}
        aria-label={t("planner.moveSlotDown", { category })}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 19L3 5h18z" />
        </svg>
      </button>
      {children}
    </div>
  );
}

// Keeps the focus on a moved slot's ▲ or ▼ once its row is in its new place,
// or on the other one when that is now disabled. `keys` are the slots in the
// order shown; `focusAfterMove` takes the slot and the place it is going to.
function useMoveFocus(keys: readonly string[]) {
  const list = useRef<HTMLOListElement>(null);
  const pending = useRef<{ key: string; to: number; offset: SlotMove } | null>(null);
  useEffect(() => {
    const move = pending.current;
    if (!move || keys.indexOf(move.key) !== move.to) return;
    pending.current = null;
    const button = (offset: SlotMove) =>
      list.current?.querySelector<HTMLButtonElement>(`[data-move="${CSS.escape(`${move.key}:${offset}`)}"]`);
    const pressed = button(move.offset);
    (pressed && !pressed.disabled ? pressed : button(move.offset === -1 ? 1 : -1))?.focus();
  });
  const focusAfterMove = (key: string, to: number) => {
    pending.current = { key, to, offset: to < keys.indexOf(key) ? -1 : 1 };
  };
  return { list, focusAfterMove };
}

// Edit Meal's slots, as changed on the form. A tap opens the slot picker when
// `onPickSlot` is given, and ▲ or ▼ moves the slot on the form when
// `onMoveSlot` is. A slot added on the form, one of `added`, is not in the
// Meal yet, so it opens no picker: its x takes it off with `onRemoveAdded`,
// as on New Meal. `slotErrors` are the slots Save refused, under their row.
function EditMealSlotList({
  slots,
  added = new Set(),
  slotErrors = [],
  onPickSlot,
  onMoveSlot,
  onRemoveAdded,
}: {
  slots: PlannerMealSlot[];
  added?: ReadonlySet<string>;
  slotErrors?: MealSlotChangeError[];
  onPickSlot?: (slot: PlannerMealSlot) => void;
  onMoveSlot?: (index: number, offset: SlotMove) => void;
  onRemoveAdded?: (key: string) => void;
}) {
  const { list, focusAfterMove } = useMoveFocus(slots.map((slot) => slot.id));
  return (
    <ol ref={list} className={slotStyles.slotList}>
      {slots.map((slot, index) => {
        const empty = slot.food.content === "empty";
        const dashed = empty || slot.slotCategoryArchived;
        const isAdded = added.has(slot.id);
        const pick = isAdded ? undefined : onPickSlot;
        // On the food's line, as on New Meal. An empty slot has none, so its
        // chevron stays by "Not chosen yet", clear of ▲ ▼.
        const chevron = pick !== undefined && !slot.slotCategoryArchived;
        const summary = <SlotSummary slot={slot} showAmount chevron={chevron && empty} />;
        const error = slotErrors.find((refused) => refused.slotId === slot.id);
        return (
          <li
            key={slot.id}
            className={`${slotStyles.slotRow}${dashed ? ` ${slotStyles.slotRowDashed}` : ""}${onMoveSlot ? ` ${slotStyles.mealFormSlot}` : ""}${isAdded ? ` ${slotStyles.mealFormSlotRemovable}` : ""}`}
          >
            {pick ? (
              <button type="button" className={slotStyles.slotRowMain} onClick={() => pick(slot)}>
                {summary}
                {chevron && !empty && <ChevronIcon />}
              </button>
            ) : (
              <div className={slotStyles.slotRowMain}>{summary}</div>
            )}
            {onMoveSlot && (
              <SlotTools
                slotKey={slot.id}
                category={slot.slotCategoryLabel}
                index={index}
                count={slots.length}
                onMove={(offset) => {
                  focusAfterMove(slot.id, index + offset);
                  onMoveSlot(index, offset);
                }}
              >
                {isAdded && onRemoveAdded && (
                  <RemoveFormSlot category={slot.slotCategoryLabel} onRemove={() => onRemoveAdded(slot.id)} />
                )}
              </SlotTools>
            )}
            {error && <FormError>{slotErrorMessage(index + 1, slot.food, error.code)}</FormError>}
          </li>
        );
      })}
    </ol>
  );
}

// The class giving a Meal panel its week's accent: blue for next week.
export function mealPanelClass(week: Week): string {
  return week === "next" ? `${styles.mealPanel} ${styles.mealPanelNext}` : `${styles.mealPanel}`;
}

// The day a Meal panel adds to or edits, before its label.
export function MealPanelIcon() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

// Cancel and the main button at the foot of a Meal panel's form.
export function MealPanelActions({
  submitLabel,
  pending,
  onCancel,
}: {
  submitLabel: string;
  pending: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="form-actions">
      <button type="button" onClick={onCancel}>
        {t("planner.cancel")}
      </button>
      <button type="submit" className="button-primary" disabled={pending}>
        {submitLabel}
      </button>
    </div>
  );
}

// The values a Meal form shows, kept as sent when a submit is rejected. Only
// adding has a Meal Type to pick.
export interface MealFormValues {
  mealTypeId?: string;
  hour: string;
  name: string;
  untracked: boolean;
  // The slots added while adding.
  slots?: NewMealSlotInput[];
  // "Repeat on": each ticked weekday's number.
  repeatOn: string[];
}

// What "Repeat on" can do on a Meal form: nothing on a Meal dated before the
// viewer's date (`past`), and nothing on Edit Meal for a Meal of a Meal
// Series that ended (`locked`), which shows its series' days. On a Meal of a
// series still repeating, `seriesStartedOn` is the day it started.
export interface RepeatOnState {
  past: boolean;
  locked: boolean;
  seriesStartedOn?: string;
}

// Whether a Meal on `date` is before the viewer's date, so it can't repeat.
// Not yet known before hydration, when it is taken as today.
export function useIsPastDay(date: string): boolean {
  const now = useViewerNow();
  return now !== null && date < now.date;
}

// A Meal form's action, sent the viewer's date as they submitted: "Repeat
// on" is checked against it.
export function withViewerToday<State>(action: (state: State, formData: FormData) => Promise<State>) {
  return (state: State, formData: FormData) => {
    formData.set("today", viewerToday());
    return action(state, formData);
  };
}

// The Meal form's cards, without its buttons: Basics, Slots, and Tracking and
// repeat, under a banner counting the errors once a submit is rejected.
// Adding offers `mealTypes` as chips, with `mealTypeHint` under them, and
// shows `slotsCard`, its NewMealSlotsCard, whose refused slots `slotErrors`
// holds; `editing` shows its Meal Type locked and lists its slots, as
// changed on the form, with the ones Save refused in `editSlotErrors`.
// Mounted again on every submit, so it starts from what was sent.
export function MealFormFields({
  errors,
  slotErrors = [],
  editSlotErrors = [],
  values,
  repeat,
  mealTypes,
  mealTypeHint = t("planner.mealTypeHint"),
  slotsCard,
  editing,
  onPickSlot,
  onMoveSlot,
}: {
  errors: MealFieldError[];
  slotErrors?: NewMealSlotRowError[];
  editSlotErrors?: MealSlotChangeError[];
  values: MealFormValues;
  repeat: RepeatOnState;
  mealTypes: PickerOption[];
  mealTypeHint?: string;
  slotsCard?: ReactNode;
  editing?: Pick<PlannerMeal, "mealTypeLabel" | "slots"> & {
    // The keys of the slots added on the form, among `slots`.
    added: ReadonlySet<string>;
    // Opens Add a slot, and takes off a slot added on the form.
    onAddSlot: () => void;
    onRemoveAdded: (key: string) => void;
  };
  // Opens the slot picker for a slot of the Meal being edited.
  onPickSlot?: (slot: PlannerMealSlot) => void;
  // Moves the slot at `index` of the Meal being edited one place up (-1) or
  // down (1) on the form.
  onMoveSlot?: (index: number, offset: SlotMove) => void;
}) {
  const [picked, setPicked] = useState(values.mealTypeId ?? "");
  const { invalid, messages, shownCount, watch } = useMealErrors(errors);
  const mealType = editing?.mealTypeLabel ?? mealTypes.find((option) => option.id === picked)?.label;

  return (
    <div className={styles.fieldWatch} {...watch}>
      <MealFormBanner
        rejected={errors.length + slotErrors.length + editSlotErrors.length > 0}
        count={shownCount + slotErrors.length + editSlotErrors.length}
        editing={editing !== undefined}
      />
      {messages(FORM_LEVEL)}
      <FormCard title={t("planner.basics")}>
        {editing ? (
          <div className="form-field">
            <span className="form-field-label">{t("planner.mealType")}</span>
            <span className="field-locked">
              <LockIcon />
              {editing.mealTypeLabel}
            </span>
            <p className="field-hint">{t("planner.mealTypeLocked")}</p>
          </div>
        ) : (
          <fieldset className="form-field">
            <legend>{t("planner.mealType")}</legend>
            <div className="chips">
              {mealTypes.map((option) => (
                <label key={option.id} className={`chip ${styles.mealTypeChip}`}>
                  <input
                    type="radio"
                    name="mealTypeId"
                    value={option.id}
                    defaultChecked={option.id === picked}
                    onChange={() => setPicked(option.id)}
                    {...invalid("mealType")}
                  />
                  {option.label}
                </label>
              ))}
            </div>
            {/* The error takes the hint's place. */}
            {messages("mealType") ?? <p className="field-hint">{mealTypeHint}</p>}
          </fieldset>
        )}
        <div className="form-field">
          <div className={styles.mealFormRow}>
            <label className="form-field">
              {t("planner.hour")}
              <input
                name="hour"
                defaultValue={values.hour}
                placeholder={t("planner.hourPlaceholder")}
                autoComplete="off"
                autoFocus={editing !== undefined}
                {...invalid("hour")}
              />
            </label>
            <label className="form-field">
              <span>
                {t("planner.nameLabel")}
                <span className={styles.formFieldOptional}>{t("planner.optional")}</span>
              </span>
              <input
                name="name"
                maxLength={NAME_MAX_LENGTH}
                defaultValue={values.name}
                placeholder={
                  mealType ? t("planner.namePlaceholder", { mealType }) : t("planner.namePlaceholderNoMealType")
                }
                {...invalid("name")}
              />
            </label>
          </div>
          {messages("hour")}
          {messages("name")}
        </div>
      </FormCard>
      {editing ? (
        <FormCard title={t("planner.slots")}>
          {editing.slots.length > 0 ? (
            <EditMealSlotList
              slots={editing.slots}
              added={editing.added}
              slotErrors={editSlotErrors}
              onPickSlot={onPickSlot}
              onMoveSlot={onMoveSlot}
              onRemoveAdded={editing.onRemoveAdded}
            />
          ) : (
            <p className={styles.mealFormNoSlots}>{t("planner.noSlots")}</p>
          )}
          <AddFormSlot onAdd={editing.onAddSlot} />
        </FormCard>
      ) : (
        slotsCard
      )}
      <FormCard title={t("planner.trackingAndRepeat")}>
        <UntrackedSwitch untracked={values.untracked} />
        <RepeatOn ticked={values.repeatOn} {...repeat} invalid={invalid("repeatOn")} message={messages("repeatOn")} />
      </FormCard>
    </div>
  );
}

// Untracked as a switch: a checkbox named by "Untracked", with what it means
// under it. The whole row is its label, so a tap anywhere on it flips it.
function UntrackedSwitch({ untracked }: { untracked: boolean }) {
  const id = useId();
  return (
    <label className={styles.mealFormSwitch}>
      <span id={`${id}-name`} className={styles.mealFormSwitchName}>
        <StatusIcon status="untracked" />
        {t("planner.untracked")}
      </span>
      <span id={`${id}-hint`} className="field-hint">
        {t("planner.untrackedHint")}
      </span>
      <input
        type="checkbox"
        role="switch"
        name="untracked"
        defaultChecked={untracked}
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-hint`}
      />
    </label>
  );
}

// "Repeat on": the seven weekdays as tick boxes, Monday first. None is no
// repeat, one is weekly, all seven is daily. On a past Meal they show
// disabled, with why; on a Meal of a Meal Series that ended, its days,
// disabled. On a Meal of a series still repeating, the hint says how a
// change applies. An error takes the hint's place.
function RepeatOn({
  ticked,
  past,
  locked,
  seriesStartedOn,
  invalid,
  message,
}: RepeatOnState & {
  ticked: string[];
  invalid: object;
  message: ReactNode;
}) {
  const disabled = past || locked;
  return (
    <fieldset className={`form-field ${styles.mealFormRepeat}`} disabled={disabled}>
      <legend>{t("planner.repeatOn")}</legend>
      <div className="chips">
        {WEEKDAYS.map((weekday) => (
          <label key={weekday} className={`chip ${styles.repeatDayChip}`}>
            <input
              type="checkbox"
              name="repeatOn"
              value={weekday}
              defaultChecked={ticked.includes(String(weekday))}
              {...invalid}
            />
            {weekdayName(weekday)}
          </label>
        ))}
      </div>
      {message ??
        (past ? (
          <p className="field-hint">{t("planner.repeatOnPast")}</p>
        ) : seriesStartedOn !== undefined ? (
          <p className="field-hint">{t("planner.repeatOnSeries", { date: formatMealDate(seriesStartedOn) })}</p>
        ) : (
          !locked && <p className="field-hint">{t("planner.repeatOnHint")}</p>
        ))}
    </fieldset>
  );
}

// Over a Meal form once a submit is rejected: "Fix 2 things to add this
// Meal. They're marked in red below." `count` is every error, the refused
// slots' too; none shows nothing. `rejected` is whether a submit was: a field
// left wrong before one shows only its own error, so the form doesn't move
// while it is being filled in. The buttons are below the fields, so it
// scrolls back up to it. Mounted again on every submit, as the form is.
function MealFormBanner({ rejected, count, editing = false }: { rejected: boolean; count: number; editing?: boolean }) {
  const banner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    banner.current?.scrollIntoView({ block: "nearest" });
  }, []);
  if (!rejected || count === 0) return null;
  return (
    <FormBanner ref={banner}>
      <FixMessage count={count} editing={editing} />
    </FormBanner>
  );
}

// "Fix 2 things to add this Meal. They're marked in red below."
function FixMessage({ count, editing }: { count: number; editing: boolean }) {
  return count === 1 ? (
    <>
      <strong>{t(editing ? "planner.fixToSaveOne" : "planner.fixToAddOne")}</strong> {t("planner.fixWhereOne")}
    </>
  ) : (
    <>
      <strong>{t(editing ? "planner.fixToSave" : "planner.fixToAdd", { count })}</strong> {t("planner.fixWhere")}
    </>
  );
}

// The form is mounted again on every submit, so its errors are new with it.
// Leaving the hour or name checks it again.
export function useMealErrors(errors: MealFieldError[]) {
  return useFieldErrors(
    errors,
    (error) => MEAL_ERROR_FIELDS[error],
    (error) => t(`planner.error.${error}`),
    {
      from: errors,
      check: (form) => {
        const field = formFields(form);
        const parsed = parseMealChanges({ hour: field("hour"), name: field("name"), untracked: false });
        return parsed.ok ? [] : parsed.errors;
      },
    },
  );
}
