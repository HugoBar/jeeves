"use client";

import { useActionState, useState } from "react";
import { asksWhichMeals } from "@/core/meals";
import type { Week } from "@/core/planner";
import type { SlotMove } from "@/core/slot-order";
import { mealPanelLabel, t } from "@/strings";
import { SidePanel } from "../../../_components/side-panel/side-panel";
import { editMealAction, type MealChangesFormState } from "../../actions";
import { AddSlotBody, addSlotTitle, addToMealForm, type AddSlotScreen } from "../add-slot/add-slot";
import { DeleteMealSheet } from "../delete-meal-sheet/delete-meal-sheet";
import {
  hasSlotEdits,
  moveShownSlot,
  NO_SLOT_EDITS,
  withAddedSlotRemoved,
  withSlotAdded,
  withSlotRemoved,
  withSlotCategory,
  shownSlots,
  type SlotEdits,
} from "./edit-meal-slots";
import type { PlannerMeal, PlannerMealSlot, SlotPickers } from "../meal-card/meal-card";
import {
  draftSlot,
  MealFormFields,
  MealPanelActions,
  MealPanelIcon,
  mealPanelClass,
  type Submitted,
  useIsPastDay,
  withViewerToday,
} from "../meal-form/meal-form";
import { placeIn } from "../portions-shortfall/portions-shortfall";
import { useAskWhichMeals } from "../series-scope-sheet/series-scope-sheet";
import { SlotPickerBody, slotPickerHeading, startScreen, type SlotPickerScreen } from "../slot-picker/slot-picker";
import formStyles from "../meal-form/meal-form.module.css";

// Edit Meal in the side panel, on a Planned Meal. Its Meal Type is shown but
// never changes. Closing it without saving discards the changes quietly.
export function EditMealPanel({
  meal,
  week,
  pickers,
  onClose,
}: {
  meal: PlannerMeal;
  week: Week;
  pickers: SlotPickers;
  onClose: () => void;
}) {
  const [picking, setPicking] = useState<SlotPicking | null>(null);
  const [slotEdits, setSlotEdits] = useState(NO_SLOT_EDITS);
  const [addingSlot, setAddingSlot] = useState<AddSlotScreen | null>(null);
  return (
    <EditMealPanelView
      meal={meal}
      week={week}
      pickers={pickers}
      picking={picking}
      onPicking={setPicking}
      slotEdits={slotEdits}
      onSlotEdits={setSlotEdits}
      addingSlot={addingSlot}
      onAddingSlot={setAddingSlot}
      onClose={onClose}
    />
  );
}

// A slot of the Meal being picked for, and the picker's screen.
export type SlotPicking = { slotId: string; screen: SlotPickerScreen };

// Edit Meal, or in its place the slot picker for one of its slots, or Add a
// slot (`addingSlot`), headed "Back to {Meal}": nothing stacks on top of the
// panel. The form stays mounted, hidden, so what was typed in it is still
// there on the way back. A slot removed meanwhile, or on the form, goes back
// to the form. The slots show `slotEdits`, kept until Save; the picker's
// Remove Slot and Change Slot Category add to them, as does Add a slot with
// its food, while the picker's food is written straight away.
export function EditMealPanelView({
  meal,
  week,
  pickers,
  picking,
  onPicking,
  slotEdits,
  onSlotEdits,
  addingSlot,
  onAddingSlot,
  onClose,
}: {
  meal: PlannerMeal;
  week: Week;
  pickers: SlotPickers;
  picking: SlotPicking | null;
  onPicking: (picking: SlotPicking | null) => void;
  slotEdits: SlotEdits;
  onSlotEdits: (edits: SlotEdits) => void;
  addingSlot: AddSlotScreen | null;
  onAddingSlot: (screen: AddSlotScreen | null) => void;
  onClose: () => void;
}) {
  const label = meal.name ?? meal.mealTypeLabel;
  // Added with a non-Archived Slot Category, so none is looked up Archived.
  const slots = shownSlots(meal.slots, slotEdits, pickers.slotCategories, ({ key, input }) =>
    draftSlot(key, input, pickers, []),
  );
  const pickedSlot = picking ? slots.find((slot) => slot.id === picking.slotId) : undefined;
  const back = () => onPicking(null);
  const backTo = (onBack: () => void) => ({ label: t("planner.picker.backTo", { meal: label }), onBack });
  const mealFormAndDelete = (
    <>
      <EditMealForm
        meal={meal}
        slots={slots}
        slotEdits={slotEdits}
        onMoveSlot={(index, offset) => onSlotEdits(moveShownSlot(slotEdits, slots, index, offset))}
        onPickSlot={(slot) => onPicking({ slotId: slot.id, screen: startScreen(slot) })}
        onAddSlot={() => onAddingSlot({ kind: "food" })}
        onRemoveAdded={(key) => onSlotEdits(withAddedSlotRemoved(slotEdits, key))}
        onDone={onClose}
      />
      <DeleteMealCard meal={meal} label={label} onDeleted={onClose} />
    </>
  );
  return (
    <SidePanel
      className={mealPanelClass(week)}
      onClose={onClose}
      {...(addingSlot
        ? { back: backTo(() => onAddingSlot(null)), title: addSlotTitle(addingSlot), screen: `addSlot-${addingSlot.kind}` }
        : picking && pickedSlot
          ? { ...slotPickerHeading(meal, pickedSlot, picking.screen), back: backTo(back) }
          : {
            icon: <MealPanelIcon />,
            label: mealPanelLabel(meal.date, week, "editing"),
            title: t("planner.panel.editTitle", { name: label }),
          })}
    >
      {addingSlot && (
        <AddSlotBody
          pickers={pickers}
          screen={addingSlot}
          onScreen={onAddingSlot}
          add={addToMealForm(pickers, (input) => onSlotEdits(withSlotAdded(slotEdits, input)))}
          // After the slots as the form shows them; the hour and Untracked as saved.
          place={placeIn(meal, slots)}
          onDone={() => onAddingSlot(null)}
        />
      )}
      {!addingSlot && picking && pickedSlot && (
        <SlotPickerBody
          meal={meal}
          slot={pickedSlot}
          pickers={pickers}
          screen={picking.screen}
          onScreen={(screen) => onPicking({ slotId: pickedSlot.id, screen })}
          onDone={back}
          slotsBefore={slots.slice(0, slots.indexOf(pickedSlot))}
          keptUntilSave={{
            setSlotCategory: (slotCategoryId) => onSlotEdits(withSlotCategory(slotEdits, pickedSlot.id, slotCategoryId)),
            remove: () => {
              onSlotEdits(withSlotRemoved(slotEdits, pickedSlot.id));
              back();
            },
          }}
        />
      )}
      {/* The same element either way, so the form isn't mounted again. */}
      <div className={formStyles.mealPanelContent} hidden={addingSlot !== null || pickedSlot !== undefined}>
        {mealFormAndDelete}
      </div>
    </SidePanel>
  );
}

// `slots` are the Meal's as changed on the form. Once `slotEdits` changed
// them, Save sends their order, the ones removed and the new Slot Categories
// only, so a slot added, removed or given a Slot Category elsewhere meanwhile
// keeps that change. On a Meal of a Meal Series, a changed hour, name,
// Untracked or slots first asks which Meals it applies to (core's
// asksWhichMeals), then submits with the answer (useAskWhichMeals).
function EditMealForm({
  meal,
  slots,
  slotEdits,
  onMoveSlot,
  onPickSlot,
  onAddSlot,
  onRemoveAdded,
  onDone,
}: {
  meal: PlannerMeal;
  slots: PlannerMealSlot[];
  slotEdits: SlotEdits;
  onMoveSlot: (index: number, offset: SlotMove) => void;
  onPickSlot: (slot: PlannerMealSlot) => void;
  onAddSlot: () => void;
  onRemoveAdded: (key: string) => void;
  onDone: () => void;
}) {
  const [state, action, pending] = useActionState(
    withViewerToday(async ({ submits, ...previous }: Submitted<MealChangesFormState>, formData: FormData) => {
      const next = await editMealAction(meal.id, previous, formData);
      if (next.errors.length === 0 && next.slotErrors.length === 0) onDone();
      return { ...next, submits: submits + 1 };
    }),
    {
      errors: [],
      slotErrors: [],
      values: {
        hour: meal.hour,
        name: meal.name ?? "",
        untracked: meal.untracked,
        repeatOn: (meal.repeats ?? []).map(String),
      },
      submits: 0,
    },
  );
  const past = useIsPastDay(meal.date);
  const question = useAskWhichMeals({
    meal,
    asks: (data) =>
      asksWhichMeals(meal, {
        hour: String(data.get("hour") ?? ""),
        name: String(data.get("name") ?? ""),
        untracked: data.get("untracked") === "on",
        slots,
      }),
  });
  return (
    <>
      <form action={action} className="form-cards" noValidate onSubmit={question.onSubmit}>
        <MealFormFields
          key={state.submits}
          errors={state.errors}
          editSlotErrors={state.slotErrors}
          values={state.values}
          repeat={{
            past,
            locked: meal.series?.ended === true,
            seriesStartedOn: meal.series && !meal.series.ended ? meal.series.startedOn : undefined,
          }}
          mealTypes={[]}
          editing={{
            mealTypeLabel: meal.mealTypeLabel,
            slots,
            added: new Set(slotEdits.added.map((slot) => slot.key)),
            onAddSlot,
            onRemoveAdded,
          }}
          onPickSlot={onPickSlot}
          onMoveSlot={onMoveSlot}
        />
        {hasSlotEdits(slotEdits) && (
          <>
            {slots.map((slot) => (
              <input key={slot.id} type="hidden" name="slotOrder" value={slot.id} />
            ))}
            {slotEdits.removed.map((slotId) => (
              <input key={slotId} type="hidden" name="removedSlotId" value={slotId} />
            ))}
            {slots
              .filter((slot) => slot.id in slotEdits.slotCategories)
              .flatMap((slot) => [
                <input key={`${slot.id}:id`} type="hidden" name="changedSlotId" value={slot.id} />,
                <input key={`${slot.id}:category`} type="hidden" name="changedSlotCategoryId" value={slot.slotCategoryId} />,
              ])}
            {slotEdits.added.flatMap(({ key, input }) => [
              <input key={`${key}:key`} type="hidden" name="addedSlotKey" value={key} />,
              <input key={`${key}:food`} type="hidden" name="addedSlotFood" value={input.food} />,
              <input key={`${key}:amount`} type="hidden" name="addedSlotAmount" value={input.amount} />,
              <input key={`${key}:category`} type="hidden" name="addedSlotCategoryId" value={input.slotCategoryId} />,
            ])}
          </>
        )}
        {question.field}
        <MealPanelActions submitLabel={t("planner.save")} pending={pending} onCancel={onDone} />
      </form>
      {question.sheet}
    </>
  );
}

// The foot of Edit Meal. Delete asks first in a sheet, which Meals for a
// Meal of a Meal Series.
function DeleteMealCard({ meal, label, onDeleted }: { meal: PlannerMeal; label: string; onDeleted: () => void }) {
  const [deleting, setDeleting] = useState(false);
  return (
    <section className={`card ${formStyles.mealPanelDelete}`}>
      <h3>{t("planner.panel.delete")}</h3>
      <p>{t("planner.panel.deleteBody")}</p>
      <button type="button" className="button-danger" onClick={() => setDeleting(true)}>
        {t("planner.menu.deleteMeal")}
      </button>
      {deleting && (
        <DeleteMealSheet meal={meal} label={label} onDeleted={onDeleted} onClose={() => setDeleting(false)} />
      )}
    </section>
  );
}
