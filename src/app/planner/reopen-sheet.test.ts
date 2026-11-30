import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PlannerMeal } from "./meal-card";
import { ReopenSheet } from "./reopen-sheet";

// Thursday 29 Oct 2026: this week runs 26 Oct–1 Nov, next week 2–8 Nov.
const today = "2026-10-29";

const text = (markup: string) =>
  markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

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

describe("the Reopen sheet", () => {
  const sheet = (overrides: Partial<PlannerMeal> = {}, sheetToday = today) =>
    renderToStaticMarkup(
      createElement(ReopenSheet, {
        meal: meal({ status: "confirmed", hour: "08:00", name: "Overnight oats", ...overrides }),
        today: sheetToday,
        onClose: () => {},
      }),
    );
  const effects = (html: string) => [...html.matchAll(/<li class="([^"]*)">(.*?)<\/li>/g)].map((li) => [li[1], text(li[2]!)]);
  const addsBack = (html: string) =>
    [...html.matchAll(/<div class="reopen-adds-back-row"><dt>(.*?)<\/dt><dd>(.*?)<\/dd><\/div>/g)].map((row) => [
      text(row[1]!),
      text(row[2]!),
    ]);

  it("is headed with the Meal's day and hour, and Reopen {Meal}?", () => {
    const html = sheet({ date: "2026-10-27" });
    expect(text(/<span class="sheet-eyebrow">(.*?)<\/span>/.exec(html)![1]!)).toBe("Tue 27 Oct · 08:00");
    expect(text(/<h2 [^>]*>(.*?)<\/h2>/.exec(html)![1]!)).toBe("Reopen Overnight oats?");
  });

  it("says Today in the heading of a Meal dated today", () => {
    expect(text(/<span class="sheet-eyebrow">(.*?)<\/span>/.exec(sheet())![1]!)).toBe("Today · Thu 29 Oct · 08:00");
  });

  it("names a Meal with no name by its Meal Type", () => {
    expect(text(/<h2 [^>]*>(.*?)<\/h2>/.exec(sheet({ name: null }))![1]!)).toBe("Reopen Lunch?");
  });

  it.each([
    [{}, "Confirmed"],
    [{ untracked: true }, "Confirmed · Untracked"],
    [{ status: "skipped" as const }, "Skipped"],
  ])("shows %o's current status as %s", (overrides, expected) => {
    const status = /<p class="meal-status ([^"]*)">(.*?)<\/p>/.exec(sheet(overrides))!;
    expect(text(status[2]!)).toBe(expected);
    expect(status[2]).toContain("<svg");
  });

  it("says a Meal dated today or later goes back to Planned", () => {
    expect(effects(sheet({ date: "2026-10-30" }))[0]).toEqual([
      "sheet-effect-back",
      "It goes back to Planned, so you can change it and confirm again.",
    ]);
    expect(effects(sheet())[0]![1]).toBe("It goes back to Planned, so you can change it and confirm again.");
  });

  it("says a Meal whose day has passed goes back to Unconfirmed", () => {
    expect(effects(sheet({ date: "2026-10-27" }))[0]).toEqual([
      "sheet-effect-back",
      "It goes back to Unconfirmed, because its day has passed.",
    ]);
  });

  it("lists what the Confirmation took in an Adds back to Stock box", () => {
    const html = sheet({
      addsBack: [
        { name: "Milk", defaultUnit: "ml", quantity: 200 },
        { name: "Oat flakes", defaultUnit: "g", quantity: 1800 },
      ],
    });
    expect(effects(html)[1]).toEqual([
      "sheet-effect-add",
      "Exactly what confirming took is added back, as Stock Movements linked to this Meal.",
    ]);
    expect(text(/<p class="reopen-adds-back-label">(.*?)<\/p>/.exec(html)![1]!)).toBe("Adds back to Stock");
    expect(addsBack(html)).toEqual([
      ["Milk", "+ 200 ml"],
      ["Oat flakes", "+ 1,800 g"],
    ]);
  });

  it.each([
    [{ status: "skipped" as const }, "Nothing was taken when it was Skipped, so nothing is added back."],
    [{ untracked: true }, "Nothing was taken when it was Confirmed as Untracked, so nothing is added back."],
    [{}, "Nothing was taken when it was Confirmed, so nothing is added back."],
  ])("says nothing is added back for %o, with no box", (overrides, expected) => {
    const html = sheet(overrides);
    expect(effects(html)[1]).toEqual(["sheet-effect-kept", expected]);
    expect(html).not.toContain("reopen-adds-back");
  });

  it("has Cancel and Reopen at its foot", () => {
    const foot = /<div class="sheet-actions">(.*?)<\/div>/.exec(sheet())![1]!;
    expect([...foot.matchAll(/<button [^>]*>(.*?)<\/button>/g)].map((button) => text(button[1]!))).toEqual([
      "Cancel",
      "Reopen",
    ]);
  });
});
