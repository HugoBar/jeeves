import { describe, expect, it } from "vitest";
import {
  hasRepeatsLeft,
  parseRepeatId,
  parseRepeatOn,
  parseRepeatSlotId,
  repeatDates,
  repeatId,
  repeatOnChange,
  repeatSlotId,
} from "./index";

// 2026-11-12 is a Thursday.
const TODAY = "2026-11-12";

describe("parseRepeatOn", () => {
  it("is the ticked weekdays, Monday first, each once", () => {
    expect(parseRepeatOn(["5", "1", "3", "1"], TODAY, TODAY)).toEqual({ ok: true, weekdays: [1, 3, 5] });
  });

  it("is no repeat when nothing is ticked, even on a past Meal", () => {
    expect(parseRepeatOn([], "2026-11-10", TODAY)).toEqual({ ok: true, weekdays: [] });
  });

  it("lets a Meal later than today repeat", () => {
    expect(parseRepeatOn(["7"], "2026-11-20", TODAY)).toEqual({ ok: true, weekdays: [7] });
  });

  it("refuses ticks on a Meal dated before today", () => {
    expect(parseRepeatOn(["1"], "2026-11-11", TODAY)).toEqual({ ok: false, error: "pastMealRepeat" });
  });

  it("refuses a tick that is not a weekday", () => {
    for (const tick of ["0", "8", "mon", "1.5", ""]) {
      expect(parseRepeatOn([tick], TODAY, TODAY)).toEqual({ ok: false, error: "invalidWeekday" });
    }
  });
});

describe("repeatOnChange", () => {
  // Mon to Fri.
  const was = [1, 2, 3, 4, 5] as const;

  it("is the newly unticked days, whatever is newly ticked", () => {
    expect(repeatOnChange(was, [1, 3, 5, 6])).toEqual({ kind: "change", removed: [2, 4] });
  });

  it("removes nothing when days are only added", () => {
    expect(repeatOnChange(was, [1, 2, 3, 4, 5, 6])).toEqual({ kind: "change", removed: [] });
  });

  it("ends the series when every day is unticked", () => {
    expect(repeatOnChange(was, [])).toEqual({ kind: "end" });
  });

  it("changes nothing when the same days are ticked", () => {
    expect(repeatOnChange(was, [1, 2, 3, 4, 5])).toEqual({ kind: "unchanged" });
  });
});

describe("repeatDates", () => {
  // Started on Thursday the 12th, repeating Mon, Wed, Fri.
  const series = { versions: [{ startsOn: TODAY, weekdays: [1, 3, 5] as const }], deleted: [], stored: [TODAY], archived: false };

  it("is each ticked weekday in the range after the starting Meal, also before today", () => {
    expect(repeatDates(series, "2026-11-01", "2026-11-23")).toEqual([
      "2026-11-13",
      "2026-11-16",
      "2026-11-18",
      "2026-11-20",
      "2026-11-23",
    ]);
  });

  it("skips a day with a deleted mark or a stored Meal of the series", () => {
    expect(repeatDates({ ...series, deleted: ["2026-11-16"], stored: [TODAY, "2026-11-18"] }, TODAY, "2026-11-20")).toEqual([
      "2026-11-13",
      "2026-11-20",
    ]);
  });

  it("takes each day's weekdays from the latest version starting on or before it", () => {
    // Mon, Wed, Fri until Tuesday the 17th; Tue, Thu from then on.
    const versions = [
      { startsOn: "2026-11-17", weekdays: [2, 4] as const },
      { startsOn: TODAY, weekdays: [1, 3, 5] as const },
    ];
    expect(repeatDates({ ...series, versions }, TODAY, "2026-11-24")).toEqual([
      "2026-11-13",
      "2026-11-16",
      "2026-11-17",
      "2026-11-19",
      "2026-11-24",
    ]);
    // A range starting after the change takes the later version from its first day.
    expect(repeatDates({ ...series, versions }, "2026-11-20", "2026-11-26")).toEqual(["2026-11-24", "2026-11-26"]);
  });

  it("has none from the day an ending version starts", () => {
    const versions = [...series.versions, { startsOn: "2026-11-18", weekdays: [] }];
    expect(repeatDates({ ...series, versions }, TODAY, "2026-11-30")).toEqual(["2026-11-13", "2026-11-16"]);
  });

  it("has none while its Meal Type is Archived", () => {
    expect(repeatDates({ ...series, archived: true }, TODAY, "2026-11-30")).toEqual([]);
  });
});

describe("a calculated repeat's made-up id", () => {
  const SERIES = "0b6e0d3c-6f0a-4c39-9a52-0d1c8f4e2a71";

  it("names its series and day, and reads back as them", () => {
    const id = repeatId(SERIES, "2026-11-16");
    expect(parseRepeatId(id)).toEqual({ seriesId: SERIES, date: "2026-11-16" });
  });

  it("is not a stored Meal's id, nor a series id with a malformed day", () => {
    expect(parseRepeatId(SERIES)).toBeNull();
    expect(parseRepeatId(`repeat-${SERIES}-2026-13-40`)).toBeNull();
    expect(parseRepeatId(`repeat-not-a-uuid-2026-11-16`)).toBeNull();
    expect(parseRepeatId(`${repeatId(SERIES, "2026-11-16")}-0`)).toBeNull();
  });

  it("gives each slot an id from its repeat's and its position, which reads back as them", () => {
    const id = repeatSlotId(repeatId(SERIES, "2026-11-16"), 2);
    expect(parseRepeatSlotId(id)).toEqual({ seriesId: SERIES, date: "2026-11-16", position: 2 });
    expect(parseRepeatSlotId(repeatId(SERIES, "2026-11-16"))).toBeNull();
    expect(parseRepeatSlotId(`${repeatId(SERIES, "2026-11-16")}-x`)).toBeNull();
    expect(parseRepeatSlotId(SERIES)).toBeNull();
  });
});

describe("hasRepeatsLeft", () => {
  // Started on Thursday the 12th, repeating Mondays.
  const series = { versions: [{ startsOn: TODAY, weekdays: [1] as const }], deleted: [], stored: [], archived: false };

  it("is true while the series runs, even with its Meal Type Archived", () => {
    expect(hasRepeatsLeft(series)).toBe(true);
    expect(hasRepeatsLeft({ ...series, archived: true })).toBe(true);
  });

  it("is true for an ended series with a repeat before its end that is neither stored nor deleted", () => {
    const versions = [...series.versions, { startsOn: "2026-11-24", weekdays: [] }];
    expect(hasRepeatsLeft({ ...series, versions })).toBe(true);
    expect(hasRepeatsLeft({ ...series, versions, deleted: ["2026-11-16"] })).toBe(true);
  });

  it("is false for an ended series whose every repeat is stored or deleted", () => {
    const versions = [...series.versions, { startsOn: "2026-11-24", weekdays: [] }];
    expect(hasRepeatsLeft({ ...series, versions, deleted: ["2026-11-16"], stored: ["2026-11-23"] })).toBe(false);
  });

  it("is false for a series ended on its starting Meal's day", () => {
    expect(hasRepeatsLeft({ ...series, versions: [{ startsOn: TODAY, weekdays: [] }] })).toBe(false);
  });
});
