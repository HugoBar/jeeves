import { addDays, DAY_MS, fromTime, isDate, plannerWeeks, toTime } from "@/core/planner";
import { isUuid } from "@/core/uuid";

// A Meal Series: Meals repeating on chosen weekdays (spec "Meal Series",
// data-model Q5). Each repeat is an ordinary Meal (ADR 0004).

// A weekday as a Meal Series stores it: 1 is Monday, 7 is Sunday.
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];

// What deleting or changing a Meal of a Meal Series applies to: only that
// Meal, or it and every later Planned Meal of the series. Deleting them ends
// the series; changing them changes the series too.
export type SeriesScope = "this" | "following";

export type RepeatOnError = "pastMealRepeat" | "invalidWeekday";

export type RepeatOnResult = { ok: true; weekdays: Weekday[] } | { ok: false; error: RepeatOnError };

// "Repeat on" as a Meal form sends it: each ticked weekday's number. None is
// no repeat, one is weekly, all seven is daily. Only a Meal dated `today`, the
// viewer's date, or later can repeat.
export function parseRepeatOn(ticks: readonly string[], date: string, today: string): RepeatOnResult {
  const weekdays = new Set<Weekday>();
  for (const tick of ticks) {
    const weekday = WEEKDAYS.find((day) => String(day) === tick.trim());
    if (weekday === undefined) return { ok: false, error: "invalidWeekday" };
    weekdays.add(weekday);
  }
  if (weekdays.size > 0 && date < today) return { ok: false, error: "pastMealRepeat" };
  return { ok: true, weekdays: [...weekdays].sort((a, b) => a - b) };
}

// The weekday of a "YYYY-MM-DD" day, read at UTC midnight like every planner
// day.
export function weekdayOf(date: string): Weekday {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return (day === 0 ? 7 : day) as Weekday;
}

// What creating repeats needs of a series: its days, and the last day it has
// created repeats through, first its starting Meal's day.
export interface SeriesWindow {
  weekdays: readonly Weekday[];
  generatedThrough: string;
}

// The last day repeats are created through on `today`, the viewer's date:
// the end of the planner's next week.
export function repeatsThrough(today: string): string {
  return plannerWeeks(today).nextWeek[6]!;
}

// The repeats due on `today`, the viewer's date: each ticked day after
// `generatedThrough`, never before today, up to the end of the planner's next
// week. `through` is what `generatedThrough` moves on to; it never moves back,
// which keeps a repeat deleted on its own from coming back (ADR 0004). Days
// missed while the app wasn't opened are never filled in.
export function dueRepeatDates({ weekdays, generatedThrough }: SeriesWindow, today: string): { dates: string[]; through: string } {
  const last = repeatsThrough(today);
  const dayAfter = addDays(generatedThrough, 1);
  const dates: string[] = [];
  for (let date = dayAfter > today ? dayAfter : today; date <= last; date = addDays(date, 1)) {
    if (weekdays.includes(weekdayOf(date))) dates.push(date);
  }
  return { dates, through: last > generatedThrough ? last : generatedThrough };
}

// What saving "Repeat on" with `weekdays` on a Meal of the series dated
// `date` does, applied from that Meal onwards without asking (spec "Meal
// Series"). "end": every day unticked, so the series ends there. "change":
// repeats on the `removed` days after it go, and new ones come on
// `addedDates`, the newly ticked days after it, never before `today`, the
// viewer's date, through the last day the series has created repeats on;
// later ones follow as repeats fall due. Every other repeat stays as it is.
export type RepeatOnChange =
  | { kind: "unchanged" }
  | { kind: "end" }
  | { kind: "change"; removed: Weekday[]; addedDates: string[] };

// See RepeatOnChange. `series` is the series before the change.
export function repeatOnChange(
  { weekdays: was, generatedThrough }: SeriesWindow,
  weekdays: readonly Weekday[],
  date: string,
  today: string,
): RepeatOnChange {
  if (weekdays.length === 0) return { kind: "end" };
  const added = weekdays.filter((day) => !was.includes(day));
  const removed = was.filter((day) => !weekdays.includes(day));
  if (added.length === 0 && removed.length === 0) return { kind: "unchanged" };
  const dayAfter = addDays(date, 1);
  const addedDates: string[] = [];
  for (let day = dayAfter > today ? dayAfter : today; day <= generatedThrough; day = addDays(day, 1)) {
    if (added.includes(weekdayOf(day))) addedDates.push(day);
  }
  return { kind: "change", removed: [...removed], addedDates };
}

// One dated version of a Meal Series' settings: from `startsOn` on, until a
// later version starts. The first starts on the starting Meal's day. No
// weekdays ticked ends the series from that day.
export interface SeriesVersion {
  startsOn: string;
  weekdays: readonly Weekday[];
}

// What working out a series' repeats needs: its versions, the days a repeat
// was deleted on its own (deleted marks), the days it has a stored Meal on,
// and whether its Meal Type is Archived.
export interface SeriesRule<V extends SeriesVersion = SeriesVersion> {
  versions: readonly V[];
  deleted: readonly string[];
  stored: readonly string[];
  archived: boolean;
}

// The days from `from` to `to`, both included, the series repeats on: each
// day after its starting Meal whose weekday is ticked in the version in force
// that day, unless the series has a stored Meal or a deleted mark on it. A
// series whose Meal Type is Archived has none. There is no "today": days
// before the viewer's today repeat too.
export function repeatDates(rule: SeriesRule, from: string, to: string): string[] {
  const versions = [...rule.versions].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const start = versions[0]?.startsOn;
  if (rule.archived || start === undefined) return [];
  const taken = new Set([...rule.deleted, ...rule.stored]);
  const dayAfter = addDays(start, 1);
  const first = from > dayAfter ? from : dayAfter;
  // Walked as UTC times, the weekday and the version in force carried from
  // one day to the next, so a series running for years costs little: only a
  // ticked day is written out as a date.
  const starts = versions.map((version) => toTime(version.startsOn));
  const dates: string[] = [];
  let next = 0;
  let inForce = versions[0]!;
  let weekday = weekdayOf(first);
  const last = toTime(to);
  for (let time = toTime(first); time <= last; time += DAY_MS, weekday = weekday === 7 ? 1 : ((weekday + 1) as Weekday)) {
    while (next < versions.length && starts[next]! <= time) inForce = versions[next++]!;
    if (!inForce.weekdays.includes(weekday)) continue;
    const date = fromTime(time);
    if (!taken.has(date)) dates.push(date);
  }
  return dates;
}

// The version in force on `date`: the latest one starting on or before it,
// so one date never has two. None before the series starts.
export function versionInForce<V extends SeriesVersion>(versions: readonly V[], date: string): V | undefined {
  let inForce: V | undefined;
  for (const version of versions) {
    if (version.startsOn <= date && (inForce === undefined || version.startsOn > inForce.startsOn)) inForce = version;
  }
  return inForce;
}

// Whether the series has a calculated repeat left: it still runs, or it
// ended but a ticked day before its end is neither stored nor deleted. Its
// Meal Type being Archived doesn't count, as the repeats come back once it
// isn't.
export function hasRepeatsLeft(rule: SeriesRule): boolean {
  const versions = [...rule.versions].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const last = versions.at(-1);
  if (last === undefined) return false;
  if (last.weekdays.length > 0) return true;
  return repeatDates({ ...rule, archived: false }, versions[0]!.startsOn, addDays(last.startsOn, -1)).length > 0;
}

// A calculated repeat, which has no Meal row yet: its series and day.
export interface RepeatRef {
  seriesId: string;
  date: string;
}

// A calculated repeat's made-up id, which cards and actions pass around like
// any Meal id: its series id and day. It is never a uuid, so it can't be
// taken for a stored Meal's.
export function repeatId(seriesId: string, date: string): string {
  return `repeat-${seriesId}-${date}`;
}

const REPEAT_ID = /^repeat-([0-9a-f-]{36})-(\d{4}-\d{2}-\d{2})$/i;

// The series and day a made-up id names, or null if it is not one.
export function parseRepeatId(id: string): RepeatRef | null {
  const match = REPEAT_ID.exec(id);
  if (!match || !isUuid(match[1]!) || !isDate(match[2]!)) return null;
  return { seriesId: match[1]!, date: match[2]! };
}

// Whether `id` is a calculated repeat's made-up id rather than a stored
// Meal's.
export function isRepeatId(id: string): boolean {
  return parseRepeatId(id) !== null;
}

// A slot of a calculated repeat's made-up id: its repeat's and its position.
export function repeatSlotId(repeat: string, position: number): string {
  return `${repeat}-${position}`;
}

// The series, day and position a slot's made-up id names, or null if it is
// not one.
export function parseRepeatSlotId(id: string): (RepeatRef & { position: number }) | null {
  const match = /^(.*)-(\d{1,4})$/.exec(id);
  const repeat = match && parseRepeatId(match[1]!);
  return repeat ? { ...repeat, position: Number(match[2]) } : null;
}
