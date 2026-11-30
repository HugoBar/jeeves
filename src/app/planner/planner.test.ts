import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EditMealPanel } from "./edit-meal-panel";
import type { PlannerMeal } from "./meal-card";
import { AddMealPanel, AddMealPanelView, PlannerView } from "./planner";
import { markupText } from "@/app/ui-test-helpers";

type Props = ComponentProps<typeof PlannerView>;

// Thursday 29 Oct 2026: this week runs 26 Oct–1 Nov, next week 2–8 Nov.
const today = "2026-10-29";

const pickers: Props["pickers"] = {
  mealTypes: [],
  templates: [],
  slotCategories: [],
  archivedSlotCategories: [],
  slotFoods: { recipes: [], products: [] },
};

const render = (props: Partial<Props> = {}) =>
  renderToStaticMarkup(
    createElement(PlannerView, { today, week: "this", meals: [], pickers, onWeekChange: () => {}, ...props }),
  );

const meal = (overrides: Partial<PlannerMeal> = {}): PlannerMeal => ({
  id: "meal-1",
  date: today,
  hour: "12:30",
  createdAt: new Date("2026-10-20T10:00:00Z"),
  name: "Weekday Lunch",
  mealTypeLabel: "Lunch",
  mealTypeArchived: false,
  allowsLeftovers: true,
  status: "planned",
  untracked: false,
  repeats: null,
  series: null,
  slots: [],
  addsBack: [],
  takes: { ok: true, products: [] },
  ...overrides,
});

describe("the week tabs", () => {
  const tabs = (html: string) => [...html.matchAll(/<button [^>]*role="tab"[^>]*>(.*?)<\/button>/g)];

  it("offers This week and Next week as tabs", () => {
    const html = render();
    expect(html).toMatch(/role="tablist"/);
    expect(tabs(html).map((tab) => tab[1]!.replace(/<[^>]+>/g, ""))).toEqual(["This week", "Next week"]);
  });

  it("selects the week shown", () => {
    const selected = (html: string) => tabs(html).map((tab) => /aria-selected="true"/.test(tab[0]));
    expect(selected(render())).toEqual([true, false]);
    expect(selected(render({ week: "next" }))).toEqual([false, true]);
  });
});

describe("the week bar", () => {
  const label = (html: string) => /<p class="planner-week-label">(.*?)<\/p>/.exec(html)![1];

  it("names this week and its dates", () => {
    expect(label(render())).toBe("This week · 26 Oct–1 Nov");
  });

  it("names next week and its dates", () => {
    expect(label(render({ week: "next" }))).toBe("Next week · 2–8 Nov");
  });
});

describe("the day strip on phone", () => {
  const strip = (html: string) => /<nav [^>]*class="planner-strip"[^>]*>(.*?)<\/nav>/.exec(html)![1]!;
  const days = (html: string) => [...strip(html).matchAll(/<a ([^>]*)>(.*?)<\/a>/g)];

  it("shows each weekday of the week shown and its date", () => {
    expect(days(render()).map((day) => markupText(day[2]!))).toEqual([
      "Mon 26",
      "Tue 27",
      "Wed 28",
      "Thu 29",
      "Fri 30",
      "Sat 31",
      "Sun 1",
    ]);
    expect(markupText(days(render({ week: "next" }))[0]![2]!)).toBe("Mon 2");
  });

  it("marks today", () => {
    const current = days(render()).filter((day) => /aria-current="date"/.test(day[1]!));
    expect(current.map((day) => markupText(day[2]!))).toEqual(["Thu 29"]);
  });

  it("marks no day in next week", () => {
    expect(days(render({ week: "next" })).some((day) => /aria-current/.test(day[1]!))).toBe(false);
  });

  it("links each day to its heading, so a tap scrolls to it", () => {
    const html = render();
    expect(days(html)[3]![1]).toContain('href="#planner-day-2026-10-29"');
    expect(html).toMatch(/<section [^>]*id="planner-day-2026-10-29"/);
  });
});

describe("each day", () => {
  const day = (html: string, date: string) =>
    new RegExp(`<section [^>]*id="planner-day-${date}"[^>]*>(.*?)</section>`).exec(html)!;
  const heading = (html: string, date: string) => /<h2[^>]*>(.*?)<\/h2>/.exec(day(html, date)[1]!)![1]!;

  it("shows the week's days in a panel of the selected tab", () => {
    expect(render()).toMatch(/<div [^>]*role="tabpanel"[^>]*aria-labelledby="planner-tab-this"/);
    expect(render({ week: "next" })).toMatch(/<div [^>]*role="tabpanel"[^>]*aria-labelledby="planner-tab-next"/);
    expect(render({ week: "next" })).toMatch(/id="planner-day-2026-11-08"/);
    expect(render({ week: "next" })).not.toMatch(/id="planner-day-2026-10-29"/);
  });

  it("is headed Friday 30 on phone and Fri 30 on desktop", () => {
    const html = heading(render(), "2026-10-30");
    expect(html).toContain('<span class="phone-only">Friday 30</span>');
    expect(html).toContain('<span class="desktop-only">Fri 30</span>');
  });

  it("says Today on today only", () => {
    const html = render();
    expect(day(html, "2026-10-29")[0]).toMatch(/aria-current="date"/);
    expect(heading(html, "2026-10-29")).toContain('<span class="planner-today">Today</span>');
    expect(day(html, "2026-10-30")[0]).not.toMatch(/aria-current/);
    expect(heading(html, "2026-10-30")).not.toContain("Today");
  });

  it("offers + Add Meal on phone and + on desktop, named for its day", () => {
    const add = /<button [^>]*>(.*?)<\/button>/.exec(day(render(), "2026-10-29")[1]!)!;
    expect(add[0]).toContain('aria-label="Add Meal on Thursday 29"');
    expect(add[1]).toContain('<span class="phone-only">+ Add Meal</span>');
    expect(add[1]).toContain('<span class="desktop-only" aria-hidden="true">+</span>');
  });

  it("says No Meals yet when it has none", () => {
    expect(day(render(), "2026-10-29")[1]).toContain('<p class="planner-empty">No Meals yet</p>');
  });
});

describe("the Earlier this week row on phone", () => {
  const row = (html: string) => /<button [^>]*class="planner-earlier[^"]*"[^>]*>(.*?)<\/button>/.exec(html);

  it("names the days before today", () => {
    expect(markupText(/<strong>(.*?)<\/strong>/.exec(row(render())![1]!)![1]!)).toBe("Earlier this week · Mon 26 to Wed 28");
  });

  it("names the one day before today on Tuesday", () => {
    const html = render({ today: "2026-10-27" });
    expect(markupText(/<strong>(.*?)<\/strong>/.exec(row(html)![1]!)![1]!)).toBe("Earlier this week · Mon 26");
  });

  const counts = (html: string) => markupText(row(html)![1]!.replace(/<strong>.*?<\/strong>/, ""));
  const unconfirmed = (html: string) => /<span class="planner-earlier-unconfirmed">(.*?)<\/span>/.exec(row(html)![1]!);

  it("counts the Meals on those days, and only those", () => {
    const meals = [
      meal({ id: "mon", date: "2026-10-26", status: "confirmed" }),
      meal({ id: "wed", date: "2026-10-28", status: "skipped" }),
      meal({ id: "thu", date: "2026-10-29" }),
    ];
    expect(counts(render({ meals }))).toBe("2 Meals");
    expect(counts(render({ meals: meals.slice(0, 1) }))).toBe("1 Meal");
    expect(counts(render())).toBe("0 Meals");
    expect(unconfirmed(render({ meals }))).toBeNull();
  });

  it("adds how many are Unconfirmed, with the clock icon", () => {
    const meals = [
      meal({ id: "mon", date: "2026-10-26" }),
      meal({ id: "tue", date: "2026-10-27", untracked: true }),
      meal({ id: "wed", date: "2026-10-28", status: "confirmed" }),
    ];
    const html = render({ meals });
    expect(counts(html)).toBe("3 Meals · 2 Unconfirmed");
    expect(unconfirmed(html)![1]).toContain("<svg");
  });

  it("starts folded, folding away those days on phone only", () => {
    const html = render();
    expect(row(html)![0]).toContain('aria-expanded="false"');
    expect(row(html)![0]).toContain('class="planner-earlier phone-only"');
    const folded = [...html.matchAll(/<section id="planner-day-([^"]*)" class="([^"]*)"/g)]
      .filter((found) => found[2]!.split(" ").includes("planner-day-folded"))
      .map((found) => found[1]);
    expect(folded).toEqual(["2026-10-26", "2026-10-27", "2026-10-28"]);
  });

  it("is not shown on Monday, which has no earlier days", () => {
    expect(row(render({ today: "2026-10-26" }))).toBeNull();
  });

  it("is never shown in Next week", () => {
    expect(row(render({ week: "next" }))).toBeNull();
  });
});

describe("the Meal panel", () => {
  const renderAdd = (date: string, week: "this" | "next") =>
    renderToStaticMarkup(createElement(AddMealPanel, { date, week, pickers, onClose: () => {} }));
  const renderEdit = (week: "this" | "next") =>
    renderToStaticMarkup(
      createElement(EditMealPanel, { meal: meal({ date: "2026-11-03" }), week, pickers, onClose: () => {} }),
    );
  const label = (html: string) => markupText(/<p class="side-panel-label">(.*?)<\/p>/.exec(html)![1]!);
  const title = (html: string) => markupText(/<h2 [^>]*>(.*?)<\/h2>/.exec(html)![1]!);
  const buttons = (html: string) => [...html.matchAll(/<button [^>]*>(.*?)<\/button>/g)].map((b) => markupText(b[1]!));

  it("says which day a New Meal is added to, and is titled New Meal", () => {
    const html = renderAdd("2026-10-30", "this");
    expect(label(html)).toBe("Adding to: this Friday · 30 Oct");
    expect(title(html)).toBe("New Meal");
  });

  it("says which day a Meal is edited on, and is titled with its name", () => {
    const html = renderEdit("next");
    expect(label(html)).toBe("Editing: next Tuesday · 3 Nov");
    expect(title(html)).toBe("Edit Weekday Lunch");
  });

  it("takes the week's accent", () => {
    expect(renderAdd("2026-10-30", "this")).not.toMatch(/side-panel[^"]*meal-panel-next/);
    expect(renderEdit("next")).toMatch(/class="side-panel[^"]*meal-panel-next/);
  });

  it("can be closed by its close button or by Cancel", () => {
    for (const html of [renderAdd("2026-10-30", "this"), renderEdit("this")]) {
      expect(html).toMatch(/<button [^>]*aria-label="Close"/);
      expect(buttons(html)).toContain("Cancel");
    }
  });

  it("ends Edit Meal with a Delete card, and New Meal without one", () => {
    const edit = renderEdit("this");
    expect(markupText(/<section class="card meal-panel-delete">(.*?)<\/section>/.exec(edit)![1]!)).toMatch(/^Delete .*Delete this Meal$/);
    expect(renderAdd("2026-10-30", "this")).not.toContain("meal-panel-delete");
  });

  it("names its main button for what it does", () => {
    expect(buttons(renderAdd("2026-10-30", "this"))).toContain("Add Meal");
    expect(buttons(renderEdit("this"))).toContain("Save");
  });
});

describe("Add a Meal", () => {
  type ViewProps = ComponentProps<typeof AddMealPanelView>;
  const lunch = { id: "lunch", label: "Lunch", archived: false };
  const slot = (slotCategoryId: string, label: string, archived = false) => ({ slotCategoryId, label, archived });
  const weekdayLunch = {
    id: "weekday-lunch",
    label: "Weekday Lunch",
    hour: "12:30",
    mealType: lunch,
    slots: [slot("main", "Main Dish"), slot("veg", "Vegetables"), slot("fruit", "Fruit")],
  };
  const familyLunch = {
    id: "family-lunch",
    label: "Family Lunch",
    hour: "13:00",
    mealType: lunch,
    slots: [slot("main", "Main Dish"), slot("side", "Side Dish")],
  };
  const oats = {
    id: "oats",
    label: "Overnight oats",
    hour: "08:00",
    mealType: { id: "breakfast", label: "Breakfast", archived: false },
    slots: [slot("grains", "Grains")],
  };
  const withTemplates: ViewProps["pickers"] = {
    ...pickers,
    mealTypes: [
      { id: "dinner", label: "Dinner" },
      { id: "lunch", label: "Lunch" },
      { id: "breakfast", label: "Breakfast" },
    ],
    templates: [weekdayLunch, familyLunch, oats],
    slotCategories: [
      { id: "main", label: "Main Dish", kind: "role" },
      { id: "side", label: "Side Dish", kind: "role" },
    ],
  };
  const renderView = (step: ViewProps["step"], props: Partial<ViewProps> = {}) =>
    renderToStaticMarkup(
      createElement(AddMealPanelView, {
        date: "2026-10-30",
        week: "this",
        pickers: withTemplates,
        step,
        onStep: () => {},
        addingSlot: null,
        onAddingSlot: () => {},
        onClose: () => {},
        ...props,
      }),
    );
  const title = (html: string) => markupText(/<h2 [^>]*>(.*?)<\/h2>/.exec(html)![1]!);

  describe("its first screen", () => {
    const groups = (html: string) =>
      [...html.matchAll(/<h4 class="meal-start-group">(.*?)<\/h4>\s*<ul[^>]*>(.*?)<\/ul>/gs)].map((group) => [
        markupText(group[1]!),
        [...group[2]!.matchAll(/<li>(.*?)<\/li>/gs)].map((row) => markupText(row[1]!)),
      ]);

    it("is where adding a Meal starts when there are Meal Templates", () => {
      const html = renderToStaticMarkup(
        createElement(AddMealPanel, { date: "2026-10-30", week: "this", pickers: withTemplates, onClose: () => {} }),
      );
      expect(title(html)).toBe("Add a Meal");
      expect(html).not.toContain('name="hour"');
    });

    it("lists the Meal Templates by Meal Type, each with its hour, slot count and slot categories", () => {
      expect(groups(renderView("start"))).toEqual([
        [
          "Lunch",
          [
            "Weekday Lunch 12:30 · 3 slots Main Dish Vegetables Fruit",
            "Family Lunch 13:00 · 2 slots Main Dish Side Dish",
          ],
        ],
        ["Breakfast", ["Overnight oats 08:00 · 1 slot Grains"]],
      ]);
    });

    it("says what a template copies, and that the Meal keeps no link to it", () => {
      expect(markupText(renderView("start"))).toContain(
        "From a Meal Template Copies its name, Meal Type, hour and empty slots. The Meal keeps no link to it.",
      );
    });

    it("offers each template, and Start from scratch below them, as buttons", () => {
      const html = renderView("start");
      const buttons = [...html.matchAll(/<button type="button"[^>]*>(.*?)<\/button>/gs)].map((b) => markupText(b[1]!));
      expect(buttons.slice(1)).toEqual([
        expect.stringMatching(/^Weekday Lunch /),
        expect.stringMatching(/^Family Lunch /),
        expect.stringMatching(/^Overnight oats /),
        "Start from scratch Pick a Meal Type and an hour. Add slots if you want them.",
      ]);
    });
  });

  describe("New Meal from a template", () => {
    const fromFamilyLunch = () => renderView({ template: familyLunch });
    const input = (html: string, name: string) => new RegExp(`<input [^>]*name="${name}"[^>]*>`).exec(html)?.[0] ?? "";
    const sent = (html: string, name: string) =>
      [...html.matchAll(new RegExp(`<input type="hidden" name="${name}" value="([^"]*)"`, "g"))].map((m) => m[1]);

    it("is titled with the template", () => {
      expect(title(fromFamilyLunch())).toBe("New Meal from Family Lunch");
    });

    it("picks the template's Meal Type, saying it can still be changed now", () => {
      const html = fromFamilyLunch();
      expect(/<input type="radio"[^>]*name="mealTypeId"[^>]*value="lunch"[^>]*>/.exec(html)![0]).toContain('checked=""');
      expect(/<input type="radio"[^>]*name="mealTypeId"[^>]*value="dinner"[^>]*>/.exec(html)![0]).not.toContain("checked");
      expect(markupText(html)).toContain("Copied from Family Lunch. You can change it now, not after the Meal is added.");
    });

    it("fills in the template's hour and name", () => {
      const html = fromFamilyLunch();
      expect(input(html, "hour")).toContain('value="13:00"');
      expect(input(html, "name")).toContain('value="Family Lunch"');
    });

    it("has the template's slots, all empty and in order, saying so", () => {
      const html = fromFamilyLunch();
      const rows = [...html.matchAll(/<li class="slot-row[^"]*"[^>]*>(.*?)<\/li>/gs)].map((row) => markupText(row[1]!));
      expect(rows).toEqual(["Main Dish Not chosen yet", "Side Dish Not chosen yet"]);
      expect(sent(html, "slotFood")).toEqual(["", ""]);
      expect(sent(html, "slotCategoryId")).toEqual(["main", "side"]);
      expect(markupText(html)).toContain("Copied from Family Lunch, all empty.");
    });

    // The Meal keeps it, as the template does, unless it is changed now.
    it("offers the template's Meal Type even when it is Archived", () => {
      const brunch = { ...familyLunch, mealType: { id: "brunch", label: "Brunch", archived: true } };
      const html = renderView({ template: brunch });
      expect(/<input type="radio"[^>]*name="mealTypeId"[^>]*value="brunch"[^>]*>/.exec(html)![0]).toContain('checked=""');
    });

    it("shows a slot with an Archived Slot Category by its name", () => {
      const sauces = { ...familyLunch, slots: [slot("sauces", "Sauces", true)] };
      const html = renderView(
        { template: sauces },
        { pickers: { ...withTemplates, templates: [sauces], archivedSlotCategories: [{ id: "sauces", label: "Sauces" }] } },
      );
      expect(markupText(html)).toContain("Sauces Not chosen yet");
    });
  });

  it("opens New Meal from scratch, with its own hints", () => {
    const html = renderView("scratch");
    expect(title(html)).toBe("New Meal");
    expect(markupText(html)).toContain("It can't be changed after the Meal is added.");
    expect(markupText(html)).toContain("Add slots now, or later from the Planner.");
  });

  it("shows Add a slot in New Meal's place, with a way back to it, keeping New Meal hidden", () => {
    const html = renderView("scratch", { addingSlot: { screen: { kind: "food" }, deliver: () => {} } });
    expect(title(html)).toBe("Add a slot");
    expect(html).toMatch(/<button [^>]*>.*?Back to New Meal<\/button>/s);
    expect(html).toMatch(/meal-panel-content" hidden/);
    expect(html).toContain('name="hour"');
  });
});
