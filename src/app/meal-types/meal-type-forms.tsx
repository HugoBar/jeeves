"use client";

import { useActionState, useState } from "react";
import { t } from "@/strings";
import { MEAL_TYPE_ERROR_FIELDS } from "../_helpers/field-errors";
import { NAME_MAX_LENGTH } from "@/core/names";
import { parseMealTypeFields } from "@/core/meal-types";
import { formFields, useFieldErrors, type InvalidProps } from "../_components/form-error/form-error";
import { EditableRow } from "../_components/list-row/list-row";
import { RemoveButton } from "../_components/remove-button/remove-button";
import {
  createMealTypeAction,
  editMealTypeAction,
  removeMealTypeAction,
  type MealTypeFormState,
} from "./actions";

const initialState: MealTypeFormState = { errors: [] };

function useMealTypeErrors(state: MealTypeFormState) {
  return useFieldErrors(
    state.errors,
    (error) => MEAL_TYPE_ERROR_FIELDS[error],
    (error) => t(`mealTypes.error.${error}`),
    {
      from: state,
      check: (form) => {
        const field = formFields(form);
        const parsed = parseMealTypeFields({
          name: field("name"),
          priority: field("priority"),
          allowsLeftovers: false,
        });
        return parsed.ok ? [] : parsed.errors;
      },
    },
  );
}

export function CreateMealTypeForm() {
  const [state, action, pending] = useActionState(createMealTypeAction, initialState);
  const { invalid, allMessages, watch } = useMealTypeErrors(state);
  return (
    <form action={action} className="item-form" {...watch}>
      <input name="name" maxLength={NAME_MAX_LENGTH} aria-label={t("mealTypes.name")} placeholder={t("mealTypes.name")} {...invalid("name")} />
      <MealTypeFields priority="" allowsLeftovers={false} priorityInvalidProps={invalid("priority")} />
      <button type="submit" className="button-primary" disabled={pending}>
        {t("mealTypes.add")}
      </button>
      {allMessages()}
    </form>
  );
}

// A Meal Type as listed, edited in place.
export function MealTypeRow({
  id,
  label,
  priority,
  allowsLeftovers,
}: {
  id: string;
  label: string;
  priority: number;
  allowsLeftovers: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(
    async (previous: MealTypeFormState, formData: FormData) => {
      const next = await editMealTypeAction(id, previous, formData);
      if (next.errors.length === 0) setEditing(false);
      return next;
    },
    initialState,
  );
  const { invalid, allMessages, watch } = useMealTypeErrors(state);

  if (editing) {
    return (
      <div className="list-row-open open-row">
        <form action={action} className="item-form" {...watch}>
          <input name="name" maxLength={NAME_MAX_LENGTH} aria-label={t("mealTypes.name")} defaultValue={label} autoFocus {...invalid("name")} />
          <MealTypeFields
            priority={String(priority)}
            allowsLeftovers={allowsLeftovers}
            priorityInvalidProps={invalid("priority")}
          />
          <button type="submit" className="button-primary" disabled={pending}>
            {t("mealTypes.save")}
          </button>
          <button type="button" onClick={() => setEditing(false)}>
            {t("mealTypes.cancel")}
          </button>
          {allMessages()}
        </form>
        <RemoveButton
          action={removeMealTypeAction.bind(null, id)}
          label={t("mealTypes.remove")}
          title={t("mealTypes.removeConfirm", { name: label })}
          body={t("mealTypes.removeConfirmBody")}
        />
      </div>
    );
  }

  return (
    <EditableRow editLabel={t("mealTypes.edit")} onOpen={() => setEditing(true)}>
      <span className="list-row-text">
        <span className="list-row-title">{label}</span>
        <span className="list-row-meta">
          {t(allowsLeftovers ? "mealTypes.priorityLeftoversTag" : "mealTypes.priorityTag", { priority })}
        </span>
      </span>
    </EditableRow>
  );
}

// Meal Priority and "allows Leftovers", shared by both forms.
function MealTypeFields({
  priority,
  allowsLeftovers,
  priorityInvalidProps,
}: {
  priority: string;
  allowsLeftovers: boolean;
  priorityInvalidProps: InvalidProps;
}) {
  return (
    <>
      <label>
        {t("mealTypes.priority")}
        <input name="priority" inputMode="numeric" defaultValue={priority} {...priorityInvalidProps} />
      </label>
      <label>
        <input type="checkbox" name="allowsLeftovers" defaultChecked={allowsLeftovers} />
        {t("mealTypes.allowsLeftovers")}
      </label>
    </>
  );
}
