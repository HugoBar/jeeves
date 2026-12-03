"use client";

import { Fragment, useActionState, useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { isUnconfirmed, sortMeals, type NewMealSlotInput } from "@/core/meals";
import { plannerWeeks } from "@/core/planner";
import type { SuggestionContext } from "@/db/suggestions";
import {
  dayHeadingParts,
  formatDayHeading,
  formatFillOutcome,
  formatLongDayHeading,
  formatMealCount,
  formatSlotCount,
  formatDateRange,
  mealPanelLabel,
  t,
} from "@/strings";
import { FoodCategoryPill } from "../_components/food-category-pill/food-category-pill";
import { FormCard } from "../_components/form-card/form-card";
import { SidePanel } from "../_components/side-panel/side-panel";
import { useViewerNow } from "../_helpers/viewer-clock";
import {
  createMealAction,
  fillEmptySlotsAction,
  undoFillAction,
  type FillOutcome,
  type NewMealFormState,
  type NewMealFormValues,
} from "./actions";
import { AddSlotBody, addSlotTitle, addToMealForm, type AddSlotScreen } from "./_components/add-slot/add-slot";
import { CloseWeekBanner } from "./_components/close-week-banner/close-week-banner";
import { EditMealPanel } from "./_components/edit-meal-panel/edit-meal-panel";
import { MealCard, type Pickers, type PlannerMeal, type TemplateOption, type Week } from "./_components/meal-card/meal-card";
import {
  MealPanelActions,
  MealPanelIcon,
  MealFormFields,
  mealPanelClass,
  NewMealSlotsCard,
  type NewMealPlace,
  type Submitted,
  useIsPastDay,
  withViewerToday,
} from "./_components/meal-form/meal-form";
import { UnconfirmedIcon } from "./_components/meal-status/meal-status";
import { ChevronIcon } from "./_components/slot-picker/slot-picker";
import { PlannerStockProvider } from "./_components/portions-shortfall/portions-shortfall";
import { recordFills, SuggestionsProvider, suggestionsBySlot, type FilledMeal } from "./_components/suggestions/suggestions";
import styles from "./planner.module.css";
import formStyles from "./_components/meal-form/meal-form.module.css";

// "Today" is the date in the viewer's time zone (spec "Platform"). The server
// cannot know that zone, so it renders only the heading and the browser fills
// the planner in after hydration.
export function Planner({
  meals,
  suggestions,
  priorities,
  ...pickers
}: { meals: PlannerMeal[]; suggestions: SuggestionContext; priorities: ReadonlyMap<string, number> } & Pickers) {
  const now = useViewerNow();
  const [week, setWeek] = useState<Week>("this");
  const stock = useMemo(() => ({ context: suggestions, priorities }), [suggestions, priorities]);
  if (!now)
    return (
      <div className={styles.plannerHead}>
        <h1>{t("planner.title")}</h1>
      </div>
    );
  return (
    <PlannerStockProvider value={stock}>
      <PlannerView
        today={now.date}
        week={week}
        meals={meals}
        pickers={pickers}
        suggestions={suggestions}
        onWeekChange={setWeek}
      />
    </PlannerStockProvider>
  );
}

// The Planner on `today`, showing one of its two weeks.
export function PlannerView({
  today,
  week,
  meals,
  pickers,
  suggestions,
  onWeekChange,
}: {
  today: string;
  week: Week;
  meals: PlannerMeal[];
  pickers: Pickers;
  // What Suggestions are worked out from; none without it.
  suggestions?: SuggestionContext;
  onWeekChange: (week: Week) => void;
}) {
  const weeks = plannerWeeks(today);
  const days = week === "next" ? weeks.nextWeek : weeks.thisWeek;
  // On phone, this week's days before today fold into one row.
  const earlier = week === "this" ? days.filter((date) => date < today) : [];
  const [earlierOpen, setEarlierOpen] = useState(false);
  const foldedDays = earlierOpen ? [] : earlier;
  const [panel, setPanel] = useState<MealPanel>(null);
  const weekOf = (date: string): Week => (weeks.nextWeek.includes(date) ? "next" : "this");
  // Gone once it is deleted, which closes its panel.
  const editing = panel?.kind === "edit" ? meals.find((meal) => meal.id === panel.mealId) : undefined;
  const bySlot = useMemo(
    () => (suggestions ? suggestionsBySlot(suggestions, meals, today, pickers.slotFoods) : new Map()),
    [suggestions, meals, today, pickers.slotFoods],
  );
  // The Meals fills put food in, shown highlighted until the Planner is left
  // or the Meal is edited.
  const [filled, setFilled] = useState<ReadonlyMap<string, FilledMeal>>(new Map());
  const [outcome, setOutcome] = useState<{ outcome: FillOutcome; undoable: boolean } | null>(null);
  // The same function every render, so the toast's timer isn't restarted.
  const closeToast = useCallback(() => setOutcome(null), []);
  // "Fill empty slots" plans ahead: on This week, days that have passed are
  // left alone (spec "Suggestions").
  const fillable = meals
    .filter((meal) => meal.status === "planned" && meal.date >= today && days.includes(meal.date))
    .flatMap((meal) => meal.slots.filter((slot) => bySlot.has(slot.id)).map((slot) => slot.id));
  const onFilled = (next: FillOutcome, undoable: boolean) => {
    setFilled((before) => recordFills(before, meals, next.filled));
    setOutcome({ outcome: next, undoable });
  };
  // Undo empties the slots again, which edits their Meals: none shows.
  const dropFilled = (fills: FillOutcome["filled"]) =>
    setFilled((before) => {
      const next = new Map(before);
      for (const meal of meals) if (meal.slots.some((slot) => fills.some((fill) => fill.slotId === slot.id))) next.delete(meal.id);
      return next;
    });
  return (
    <SuggestionsProvider value={{ bySlot, filled, onFilled }}>
      <div className={week === "next" ? `${styles.plannerWeek} ${styles.plannerWeekNext}` : styles.plannerWeek}>
        <div className={styles.plannerHead}>
          <div className={styles.plannerTitle}>
            <h1>{t("planner.title")}</h1>
            <FillButton slotIds={fillable} today={today} onFilled={(next) => onFilled(next, true)} />
          </div>
          <CloseWeekBanner meals={meals} today={today} />
          <WeekTabs week={week} onWeekChange={onWeekChange} />
          <WeekBar week={week} days={days} today={today} foldedDays={foldedDays} onUnfold={() => setEarlierOpen(true)} />
        </div>
        <PlannerWeek
          week={week}
          days={days}
          today={today}
          meals={meals}
          pickers={pickers}
          earlier={earlier}
          foldedDays={foldedDays}
          onEarlierToggle={() => setEarlierOpen(!earlierOpen)}
          addingOn={panel?.kind === "add" ? panel.date : null}
          onAdd={(date) => setPanel(panel?.kind === "add" && panel.date === date ? null : { kind: "add", date })}
          onEdit={(mealId) => setPanel({ kind: "edit", mealId })}
        />
        {panel?.kind === "add" && (
          <AddMealPanel
            key={panel.date}
            date={panel.date}
            week={weekOf(panel.date)}
            pickers={pickers}
            onClose={() => setPanel(null)}
          />
        )}
        {editing && (
          <EditMealPanel
            key={editing.id}
            meal={editing}
            week={weekOf(editing.date)}
            pickers={pickers}
            onClose={() => setPanel(null)}
          />
        )}
        {outcome && (
          <FillToast
            key={outcome.outcome.filled.map((fill) => fill.slotId).join()}
            outcome={outcome.outcome}
            undoable={outcome.undoable}
            onUndone={() => dropFilled(outcome.outcome.filled)}
            onClose={closeToast}
          />
        )}
      </div>
    </SuggestionsProvider>
  );
}

// "Fill empty slots": each of `slotIds` gets its Suggestion, day by day,
// highest Meal Priority first within a day. Off when none has one.
function FillButton({
  slotIds,
  today,
  onFilled,
}: {
  slotIds: string[];
  today: string;
  onFilled: (outcome: FillOutcome) => void;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className={styles.plannerFill}
      disabled={pending || slotIds.length === 0}
      onClick={() =>
        startTransition(async () => {
          onFilled(await fillEmptySlotsAction(slotIds, today));
        })
      }
    >
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 6h12M4 12h12M4 18h7M18 14v7M14.5 17.5h7" />
      </svg>
      {t("planner.fill")}
    </button>
  );
}

// How long the Fill toast stays before it goes on its own.
const FILL_TOAST_MS = 10_000;

// What the last fill or "Use all" did. A fill's has Undo, which empties again
// the slots it filled that weren't changed since. It goes after a while, on
// Undo or on ×.
function FillToast({
  outcome,
  undoable,
  onUndone,
  onClose,
}: {
  outcome: FillOutcome;
  undoable: boolean;
  onUndone: () => void;
  onClose: () => void;
}) {
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    const timer = setTimeout(onClose, FILL_TOAST_MS);
    return () => clearTimeout(timer);
  }, [onClose]);
  return (
    <div className={styles.fillToast} role="status">
      <svg aria-hidden="true" className={styles.fillToastIcon} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 6L9 17l-5-5" />
      </svg>
      <span className={styles.fillToastText}>{formatFillOutcome(outcome.filled.length, outcome.noQuantity)}</span>
      {undoable && outcome.filled.length > 0 && (
        <button
          type="button"
          className={styles.fillToastUndo}
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              await undoFillAction(outcome.filled);
              onUndone();
              onClose();
            })
          }
        >
          {t("planner.fill.undo")}
        </button>
      )}
      <button type="button" className={styles.fillToastClose} aria-label={t("planner.fill.dismiss")} onClick={onClose}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

// What the side panel shows: New Meal on a day, or Edit Meal. One at a time.
type MealPanel = { kind: "add"; date: string } | { kind: "edit"; mealId: string } | null;

// The week's name and dates, and on phone a strip of its days. Each day links
// to its heading below, so a tap scrolls to it, first unfolding it when it is
// folded into Earlier this week.
function WeekBar({
  week,
  days,
  today,
  foldedDays,
  onUnfold,
}: {
  week: Week;
  days: string[];
  today: string;
  foldedDays: string[];
  onUnfold: () => void;
}) {
  const dates = formatDateRange(days[0]!, days[6]!);
  return (
    <div className={styles.plannerWeekBar}>
      <p className={styles.plannerWeekLabel}>{t(week === "next" ? "planner.nextWeek" : "planner.thisWeek", { dates })}</p>
      <nav aria-label={t("planner.days")} className={styles.plannerStrip}>
        {days.map((date) => {
          const { weekday, day } = dayHeadingParts(date);
          return (
            <a
              key={date}
              href={`#${dayId(date)}`}
              aria-current={date === today ? "date" : undefined}
              // Shown before the link scrolls, or there is nothing to scroll to.
              onClick={foldedDays.includes(date) ? () => flushSync(onUnfold) : undefined}
            >
              <span>{weekday}</span>
              <strong>{day}</strong>
            </a>
          );
        })}
      </nav>
    </div>
  );
}

const dayId = (date: string) => `planner-day-${date}`;

const WEEKS: readonly Week[] = ["this", "next"];

// This week and Next week, each with its own accent on its dot. Arrow keys
// move between them, as tabs do.
function WeekTabs({ week, onWeekChange }: { week: Week; onWeekChange: (week: Week) => void }) {
  return (
    <div
      role="tablist"
      aria-label={t("planner.weeks")}
      className={styles.plannerTabs}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        const other = week === "this" ? "next" : "this";
        onWeekChange(other);
        document.getElementById(`planner-tab-${other}`)?.focus();
      }}
    >
      {WEEKS.map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          id={`planner-tab-${tab}`}
          aria-selected={tab === week}
          aria-controls="planner-days"
          tabIndex={tab === week ? 0 : -1}
          className={tab === "next" ? `${styles.plannerTab} ${styles.plannerTabNext}` : styles.plannerTab}
          onClick={() => onWeekChange(tab)}
        >
          <span className={styles.plannerTabDot} aria-hidden="true" />
          {t(tab === "next" ? "planner.nextWeekTab" : "planner.thisWeekTab")}
        </button>
      ))}
    </div>
  );
}

// The week's days: one under another on phone, seven columns on desktop.
function PlannerWeek({
  week,
  days,
  today,
  meals,
  pickers,
  earlier,
  foldedDays,
  onEarlierToggle,
  addingOn,
  onAdd,
  onEdit,
}: {
  week: Week;
  days: string[];
  today: string;
  meals: PlannerMeal[];
  pickers: Pickers;
  earlier: string[];
  foldedDays: string[];
  onEarlierToggle: () => void;
  addingOn: string | null;
  onAdd: (date: string) => void;
  onEdit: (mealId: string) => void;
}) {
  return (
    <div role="tabpanel" id="planner-days" aria-labelledby={`planner-tab-${week}`} className={styles.plannerDays}>
      {earlier.length > 0 && (
        <EarlierRow
          days={earlier}
          today={today}
          meals={meals.filter((meal) => earlier.includes(meal.date))}
          open={foldedDays.length === 0}
          onToggle={onEarlierToggle}
        />
      )}
      {days.map((date) => (
        <PlannerDay
          key={date}
          date={date}
          today={today}
          meals={sortMeals(meals.filter((meal) => meal.date === date))}
          pickers={pickers}
          folded={foldedDays.includes(date)}
          adding={addingOn === date}
          onAdd={() => onAdd(date)}
          onEdit={onEdit}
        />
      ))}
    </div>
  );
}

// On phone, this week's days before today, folded into one row so the
// Planner opens on today. A tap opens them above today and another folds
// them. Desktop shows every day as a column, so it has no row.
function EarlierRow({
  days,
  today,
  meals,
  open,
  onToggle,
}: {
  days: string[];
  today: string;
  meals: PlannerMeal[];
  open: boolean;
  onToggle: () => void;
}) {
  const unconfirmed = meals.filter((meal) => isUnconfirmed(meal, today)).length;
  const first = formatDayHeading(days[0]!);
  const last = formatDayHeading(days.at(-1)!);
  const range = days.length === 1 ? first : t("planner.earlierDays", { first, last });
  return (
    <button
      type="button"
      className={`${styles.plannerEarlier} phone-only`}
      aria-expanded={open}
      aria-controls={days.map(dayId).join(" ")}
      onClick={onToggle}
    >
      <span className={styles.plannerEarlierText}>
        <strong>{t("planner.earlier", { days: range })}</strong>
        <span className={styles.plannerEarlierCounts}>
          {formatMealCount(meals.length)}
          {unconfirmed > 0 && (
            <>
              {t("planner.earlierUnconfirmedPrefix")}
              <span className={styles.plannerEarlierUnconfirmed}>
                <UnconfirmedIcon />
                {t("planner.unconfirmedCount", { count: unconfirmed })}
              </span>
            </>
          )}
        </span>
      </span>
      <svg className={styles.plannerEarlierChevron} aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>
  );
}

function PlannerDay({
  date,
  today,
  meals,
  pickers,
  folded,
  adding,
  onAdd,
  onEdit,
}: {
  date: string;
  today: string;
  meals: PlannerMeal[];
  pickers: Pickers;
  folded: boolean;
  adding: boolean;
  onAdd: () => void;
  onEdit: (mealId: string) => void;
}) {
  const isToday = date === today;
  const longHeading = formatLongDayHeading(date);
  return (
    <section
      id={dayId(date)}
      className={`${styles.plannerDay}${isToday ? ` ${styles.plannerDayToday}` : ""}${folded ? ` ${styles.plannerDayFolded}` : ""}`}
      aria-current={isToday ? "date" : undefined}
    >
      <div className={styles.plannerDayHead}>
        <h2>
          <span className="phone-only">{longHeading}</span>
          <span className="desktop-only">{formatDayHeading(date)}</span>
          {isToday && <span className={styles.plannerToday}>{t("planner.today")}</span>}
        </h2>
        <button
          type="button"
          className={styles.plannerAdd}
          aria-label={t("planner.addMealOn", { day: longHeading })}
          aria-expanded={adding}
          onClick={onAdd}
        >
          <span className="phone-only">{t("planner.addMeal")}</span>
          <span className="desktop-only" aria-hidden="true">
            {t("planner.addMealShort")}
          </span>
        </button>
      </div>
      {meals.length === 0 ? (
        <p className={styles.plannerEmpty}>{t("planner.empty")}</p>
      ) : (
        <ul className={styles.plannerMeals}>
          {meals.map((meal) => (
            <li key={meal.id}>
              <MealCard meal={meal} today={today} pickers={pickers} onEdit={() => onEdit(meal.id)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// Adding a Meal in the side panel, on `date`. With Meal Templates it starts
// on Add a Meal, offering one of them or starting from scratch; without, it
// starts on New Meal. Closing it without adding discards what was typed
// quietly.
export function AddMealPanel({
  date,
  week,
  pickers,
  onClose,
}: {
  date: string;
  week: Week;
  pickers: Pickers;
  onClose: () => void;
}) {
  const [step, setStep] = useState<AddMealStep>(pickers.templates.length > 0 ? "start" : "scratch");
  const [addingSlot, setAddingSlot] = useState<AddingSlot | null>(null);
  return (
    <AddMealPanelView
      date={date}
      week={week}
      pickers={pickers}
      step={step}
      onStep={setStep}
      addingSlot={addingSlot}
      onAddingSlot={setAddingSlot}
      onClose={onClose}
    />
  );
}

// What the panel shows: Add a Meal, New Meal from scratch, or New Meal from
// the picked Meal Template.
export type AddMealStep = "start" | "scratch" | { template: TemplateOption };

// Add a slot, open in place of New Meal: its screen, what takes the slot on
// New Meal once it is picked, and where on New Meal it goes.
export type AddingSlot = { screen: AddSlotScreen; deliver: (slot: NewMealSlotInput) => void; at?: NewMealPlace };

export function AddMealPanelView({
  date,
  week,
  pickers,
  step,
  onStep,
  addingSlot,
  onAddingSlot,
  onClose,
}: {
  date: string;
  week: Week;
  pickers: Pickers;
  step: AddMealStep;
  onStep: (step: AddMealStep) => void;
  addingSlot: AddingSlot | null;
  onAddingSlot: (addingSlot: AddingSlot | null) => void;
  onClose: () => void;
}) {
  const template = typeof step === "object" ? step.template : undefined;
  const title =
    step === "start"
      ? t("planner.panel.startTitle")
      : template
        ? t("planner.panel.newFromTemplateTitle", { template: template.label })
        : t("planner.panel.newTitle");
  const back = () => onAddingSlot(null);
  return (
    <SidePanel
      {...(addingSlot
        ? {
            back: { label: t("planner.picker.backTo", { meal: title }), onBack: back },
            title: addSlotTitle(addingSlot.screen),
            screen: `addSlot-${addingSlot.screen.kind}`,
          }
        : { icon: <MealPanelIcon />, label: mealPanelLabel(date, week, "adding"), title })}
      className={mealPanelClass(week)}
      onClose={onClose}
    >
      {addingSlot && (
        <AddSlotBody
          pickers={pickers}
          screen={addingSlot.screen}
          onScreen={(screen) => onAddingSlot({ ...addingSlot, screen })}
          add={addToMealForm(pickers, addingSlot.deliver)}
          place={addingSlot.at && { ...addingSlot.at, mealId: null, date }}
          onDone={back}
        />
      )}
      {step === "start" ? (
        <AddMealStart
          templates={pickers.templates}
          onTemplate={(picked) => onStep({ template: picked })}
          onFromScratch={() => onStep("scratch")}
        />
      ) : (
        // The same element either way, so New Meal isn't mounted again and
        // keeps what was typed while a slot is added.
        <div className={formStyles.mealPanelContent} hidden={addingSlot !== null}>
          <AddMealForm
            date={date}
            pickers={pickers}
            template={template}
            onAddSlot={(deliver, at) => onAddingSlot({ screen: { kind: "food" }, deliver, at })}
            onDone={onClose}
          />
        </div>
      )}
    </SidePanel>
  );
}

// Add a Meal: the Meal Templates grouped by Meal Type, in the order
// `templates` comes in, then Start from scratch.
function AddMealStart({
  templates,
  onTemplate,
  onFromScratch,
}: {
  templates: TemplateOption[];
  onTemplate: (template: TemplateOption) => void;
  onFromScratch: () => void;
}) {
  const groups = Map.groupBy(templates, (template) => template.mealType.id);
  return (
    <div className="form-cards">
      <FormCard title={t("planner.fromTemplate")} hint={t("planner.fromTemplateHint")} className="meal-start">
        {[...groups.values()].map((group) => (
          <Fragment key={group[0]!.mealType.id}>
            <h4 className={styles.mealStartGroup}>{group[0]!.mealType.label}</h4>
            <ul className={styles.mealStartList}>
              {group.map((template) => (
                <li key={template.id}>
                  <button type="button" className={styles.mealStartOption} onClick={() => onTemplate(template)}>
                    <span className={styles.mealStartOptionText}>
                      <span className={styles.mealStartTemplateHead}>
                        <strong>{template.label}</strong>
                        <span className={styles.mealStartTemplateMeta}>
                          {t("planner.templateLine", { hour: template.hour, slots: formatSlotCount(template.slots.length) })}
                        </span>
                      </span>
                      {template.slots.length > 0 && (
                        <span className={styles.mealStartPills}>
                          {template.slots.map((slot, index) => (
                            <FoodCategoryPill key={index} label={slot.label} archived={slot.archived} />
                          ))}
                        </span>
                      )}
                    </span>
                    <ChevronIcon />
                  </button>
                </li>
              ))}
            </ul>
          </Fragment>
        ))}
      </FormCard>
      <button type="button" className={`card ${styles.mealStartOption} ${styles.mealStartScratch}`} onClick={onFromScratch}>
        <span className={styles.mealStartScratchIcon}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </span>
        <span className={styles.mealStartOptionText}>
          <strong>{t("planner.fromScratch")}</strong>
          <span className="field-hint">{t("planner.fromScratchHint")}</span>
        </span>
        <ChevronIcon />
      </button>
    </div>
  );
}

// New Meal, from scratch or filled in from `template` with its name, Meal
// Type, hour and empty slots, all of which can still change before it is
// added. The Meal keeps no link to the template.
function AddMealForm({
  date,
  pickers,
  template,
  onAddSlot,
  onDone,
}: {
  date: string;
  pickers: Pickers;
  template?: TemplateOption;
  onAddSlot: (deliver: (slot: NewMealSlotInput) => void, at: NewMealPlace) => void;
  onDone: () => void;
}) {
  const [state, action, pending] = useActionState(
    withViewerToday(async ({ submits, ...previous }: Submitted<NewMealFormState>, formData: FormData) => {
      const next = await createMealAction(date, previous, formData);
      if (next.errors.length === 0 && next.slotErrors.length === 0) onDone();
      return { ...next, submits: submits + 1 };
    }),
    { errors: [], slotErrors: [], values: template ? valuesFrom(template) : NO_VALUES, submits: 0 },
  );
  const past = useIsPastDay(date);
  // An Archived Meal Type is offered only as the template's, which the Meal
  // keeps unless another is picked.
  const mealTypes = template?.mealType.archived ? [...pickers.mealTypes, template.mealType] : pickers.mealTypes;
  const copied = template && template.slots.length > 0;
  return (
    <form action={action} className="form-cards" noValidate>
      <MealFormFields
        key={state.submits}
        errors={state.errors}
        slotErrors={state.slotErrors}
        values={state.values}
        repeat={{ past, locked: false }}
        mealTypes={mealTypes}
        mealTypeHint={template && t("planner.mealTypeFromTemplate", { template: template.label })}
        slotsCard={
          <NewMealSlotsCard
            pickers={pickers}
            archivedCategories={pickers.archivedSlotCategories}
            initial={state.values.slots}
            errors={state.slotErrors}
            hint={copied ? t("planner.slotsFromTemplate", { template: template.label }) : undefined}
            onAddSlot={onAddSlot}
          />
        }
      />
      <MealPanelActions submitLabel={t("planner.panel.addMeal")} pending={pending} onCancel={onDone} />
    </form>
  );
}

const NO_VALUES: NewMealFormValues = { mealTypeId: "", hour: "", name: "", untracked: false, slots: [], repeatOn: [] };

// New Meal filled in from a Meal Template: its slots empty, with no food.
function valuesFrom(template: TemplateOption): NewMealFormValues {
  return {
    mealTypeId: template.mealType.id,
    hour: template.hour,
    name: template.label,
    untracked: false,
    slots: template.slots.map(({ slotCategoryId }) => ({ food: "", amount: "", slotCategoryId })),
    repeatOn: [],
  };
}
