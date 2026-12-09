import { describe, expect, it } from "vitest";
import {
  forViewer,
  localDate,
  mondayOf,
  oldestUnconfirmed,
  plannerRange,
  plannerWeeks,
  unconfirmedBefore,
  unconfirmedFrom,
  viewersOldestUnconfirmed,
} from "./index";

describe("plannerWeeks", () => {
  it("is this week and next week, Monday to Sunday", () => {
    expect(plannerWeeks("2026-10-22")).toEqual({
      thisWeek: ["2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25"],
      nextWeek: ["2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01"],
    });
  });

  it("starts this week on today when today is a Monday", () => {
    expect(plannerWeeks("2026-10-19").thisWeek[0]).toBe("2026-10-19");
  });

  it("still counts a Sunday as the end of this week", () => {
    const { thisWeek, nextWeek } = plannerWeeks("2026-10-25");
    expect(thisWeek).toEqual(expect.arrayContaining(["2026-10-25"]));
    expect(thisWeek[0]).toBe("2026-10-19");
    expect(nextWeek[0]).toBe("2026-10-26");
  });

  it("runs across a year end", () => {
    const { thisWeek, nextWeek } = plannerWeeks("2026-12-31");
    expect(thisWeek).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(nextWeek[6]).toBe("2027-01-10");
  });

  it("counts 29 February in a leap year", () => {
    expect(plannerWeeks("2028-02-28").thisWeek).toEqual([
      "2028-02-28",
      "2028-02-29",
      "2028-03-01",
      "2028-03-02",
      "2028-03-03",
      "2028-03-04",
      "2028-03-05",
    ]);
  });
});

describe("plannerRange", () => {
  // Every time zone's date is within a day of the UTC date, so the range
  // covers both weeks for any viewer.
  it("covers both weeks of the day before and the day after", () => {
    // A Monday in UTC: a viewer behind UTC is still on Sunday, the week before.
    expect(plannerRange("2026-10-26")).toEqual({ from: "2026-10-19", to: "2026-11-08" });
    // A Sunday in UTC: a viewer ahead of UTC is already on Monday.
    expect(plannerRange("2026-10-25")).toEqual({ from: "2026-10-19", to: "2026-11-08" });
    // Midweek: both neighbours share its weeks.
    expect(plannerRange("2026-10-22")).toEqual({ from: "2026-10-19", to: "2026-11-01" });
  });
});

describe("mondayOf", () => {
  it("is the Monday starting the week of a date", () => {
    expect(mondayOf("2026-11-01")).toBe("2026-10-26");
    expect(mondayOf("2026-10-26")).toBe("2026-10-26");
  });
});

describe("unconfirmedBefore", () => {
  // No viewer's date is past tomorrow in UTC, so no Meal on or after it can
  // be Unconfirmed for anyone.
  it("is the day after the UTC date", () => {
    expect(unconfirmedBefore("2026-10-31")).toBe("2026-11-01");
  });
});

describe("oldestUnconfirmed", () => {
  // Older Meals are no longer asked about: Jeeves is a day-to-day companion.
  it("is the Monday of the viewer's last week", () => {
    expect(oldestUnconfirmed("2026-12-09")).toBe("2026-11-30");
    expect(oldestUnconfirmed("2026-12-07")).toBe("2026-11-30");
    expect(oldestUnconfirmed("2026-12-06")).toBe("2026-11-23");
  });
});

describe("unconfirmedFrom", () => {
  // Any viewer's date is within a day of the UTC one, so the earliest of
  // their last weeks' Mondays.
  it("is the Monday of the last week of a viewer a day behind UTC", () => {
    expect(unconfirmedFrom("2026-12-08")).toBe("2026-11-30");
    expect(unconfirmedFrom("2026-12-07")).toBe("2026-11-23");
  });
});

describe("viewersOldestUnconfirmed", () => {
  // Any viewer's date is within a day of the UTC one.
  it("is the one Monday every viewer's last week starts on, midweek", () => {
    expect(viewersOldestUnconfirmed("2026-12-09")).toEqual(["2026-11-30"]);
  });

  it("is both Mondays, earliest first, when a viewer's date can be on either side of one", () => {
    expect(viewersOldestUnconfirmed("2026-12-07")).toEqual(["2026-11-23", "2026-11-30"]);
    expect(viewersOldestUnconfirmed("2026-12-06")).toEqual(["2026-11-23", "2026-11-30"]);
  });
});

describe("forViewer", () => {
  const values = [
    { oldest: "2026-11-23", value: "from the 23rd" },
    { oldest: "2026-11-30", value: "from the 30th" },
  ];

  it("is the value worked out from the viewer's own first day still asked about", () => {
    expect(forViewer(values, "2026-12-06")).toBe("from the 23rd");
    expect(forViewer(values, "2026-12-07")).toBe("from the 30th");
  });

  // A viewer whose clock is set far from the server's, as the development
  // fake clock can be.
  it("is the latest worked out before the viewer's own, else the earliest", () => {
    expect(forViewer(values, "2027-12-08")).toBe("from the 30th");
    expect(forViewer(values, "2025-12-08")).toBe("from the 23rd");
  });
});

describe("localDate", () => {
  it("is the date of a moment where it is read, as YYYY-MM-DD", () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(localDate(new Date(2026, 10, 30, 0, 0))).toBe("2026-11-30");
  });
});
