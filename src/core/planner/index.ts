// Dates here are plain "YYYY-MM-DD" days with no time zone, as Meals store
// them (data-model Q9). Arithmetic runs on UTC midnights, which have no
// daylight saving gaps.
export const DAY_MS = 24 * 60 * 60 * 1000;

// A day as its UTC midnight, in milliseconds.
export function toTime(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

// The day of a UTC time.
export function fromTime(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

// A real calendar day written "YYYY-MM-DD", as a date input sends it.
export function isDate(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(toTime(text)) && fromTime(toTime(text)) === text;
}

export function addDays(date: string, days: number): string {
  return fromTime(toTime(date) + days * DAY_MS);
}

// How many days `to` is after `from`, negative when it is before.
export function daysBetween(from: string, to: string): number {
  return Math.round((toTime(to) - toTime(from)) / DAY_MS);
}

// The Monday of the week holding `date` (weeks run Monday to Sunday).
export function mondayOf(date: string): string {
  const weekday = new Date(toTime(date)).getUTCDay(); // 0 = Sunday
  return addDays(date, -((weekday + 6) % 7));
}

function weekFrom(monday: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

// Which planner week a Meal is shown in; null off the planner.
export type Week = "this" | "next" | null;

// The planner's two weeks, both always editable (spec "Planning").
export function plannerWeeks(today: string): { thisWeek: string[]; nextWeek: string[] } {
  const monday = mondayOf(today);
  return { thisWeek: weekFrom(monday), nextWeek: weekFrom(addDays(monday, 7)) };
}

// "Today" is the viewer's date, which the server cannot know (spec
// "Platform"). Every time zone's date is within a day of the UTC one, so this
// range holds the planner's two weeks for any viewer.
export function plannerRange(utcToday: string): { from: string; to: string } {
  return {
    from: plannerWeeks(addDays(utcToday, -1)).thisWeek[0]!,
    to: plannerWeeks(addDays(utcToday, 1)).nextWeek[6]!,
  };
}

// Meals dated before this day are the Unconfirmed ones of any viewer: every
// time zone's date is within a day of the UTC one, `utcToday` (spec
// "Platform").
export function unconfirmedBefore(utcToday: string): string {
  return addDays(utcToday, 1);
}

// The first day a Meal can still be Unconfirmed on for a viewer whose date is
// `today`: the Monday of their last week. Jeeves is a day-to-day companion,
// so older Meals are no longer asked about.
export function oldestUnconfirmed(today: string): string {
  return addDays(mondayOf(today), -7);
}

// The first day a Meal can still be Unconfirmed on for any viewer (spec
// "Platform"): every time zone's date is within a day of the UTC one,
// `utcToday`, so the oldestUnconfirmed of a viewer a day behind it.
export function unconfirmedFrom(utcToday: string): string {
  return oldestUnconfirmed(addDays(utcToday, -1));
}

// Each first day a Meal can still be Unconfirmed on for some viewer, earliest
// first: one Monday, or two when a viewer's date, within a day of the UTC
// one, `utcToday`, can be on either side of a Monday.
export function viewersOldestUnconfirmed(utcToday: string): string[] {
  const mondays = [-1, 0, 1].map((days) => oldestUnconfirmed(addDays(utcToday, days)));
  return [...new Set(mondays)];
}

// A value the server works out once for each first day a viewer could still
// be asked about (viewersOldestUnconfirmed), as it can't know the viewer's
// date.
export interface ForOldest<T> {
  oldest: string;
  value: T;
}

// The value of `values`, earliest first, worked out for the viewer whose
// date is `today`: from their own oldestUnconfirmed. A viewer whose clock is
// far from the server's, such as the development fake clock, gets the latest
// worked out before theirs, else the earliest.
export function forViewer<T>(values: readonly ForOldest<T>[], today: string): T | undefined {
  const own = oldestUnconfirmed(today);
  return (values.findLast((value) => value.oldest <= own) ?? values[0])?.value;
}

// The time of day of `moment`, "HH:MM", in the time zone of whoever runs it.
export function localHour(moment: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(moment.getHours())}:${pad(moment.getMinutes())}`;
}

// The date of `moment` in the time zone of whoever runs it.
export function localDate(moment: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}`;
}
