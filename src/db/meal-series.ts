import "server-only";
import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, notInArray, or, sql } from "drizzle-orm";
import type { MealChanges } from "@/core/meals";
import {
  dueRepeatDates,
  hasRepeatsLeft,
  parseRepeatId,
  parseRepeatSlotId,
  repeatDates,
  repeatId,
  repeatOnChange,
  repeatSlotId,
  repeatsThrough,
  versionInForce,
  weekdayOf,
  type RepeatRef,
  type SeriesScope,
  type Weekday,
} from "@/core/meal-series";
import type { Db } from "./index";
import type { Meal } from "./meals";
import {
  deletedRepeats,
  foodCategories,
  mealSeries,
  mealSeriesSlots,
  mealSeriesVersions,
  seriesVersionSlots,
  mealSlots,
  meals,
  mealTypes,
} from "./schema";

// A Meal Series' settings from one day on (schema's meal_series_versions).
type Version = typeof mealSeriesVersions.$inferSelect;

// What a version holds besides its day and slots.
type Settings = Pick<Version, "weekdays" | "hour" | "name" | "untracked">;

const settingsOf = ({ weekdays, hour, name, untracked }: Version): Settings => ({ weekdays, hour, name, untracked });

// A version's slot: the series slot it is and its Slot Category, in order.
interface VersionSlot {
  seriesSlotId: string;
  slotCategoryId: string;
}

// A Meal Series as a rule: its dated versions, first to last, each with its
// slots' Slot Categories in order, and the days a repeat of it was deleted
// on its own, in order. Nothing if it is gone.
export interface MealSeriesRule {
  mealTypeId: string;
  versions: {
    startsOn: string;
    weekdays: Weekday[];
    hour: string;
    name: string | null;
    untracked: boolean;
    slotCategoryIds: string[];
  }[];
  deleted: string[];
}

// The Meal Series as a rule (listMealSeriesRules), or undefined if it is
// gone.
export async function getMealSeriesRule(db: Db, seriesId: string): Promise<SeriesWithRule | undefined> {
  const [rule] = await listMealSeriesRules(db, seriesId);
  return rule;
}

// A Meal Series as a rule, with its id and when it was created.
type SeriesWithRule = MealSeriesRule & { id: string; createdAt: Date };

// Every Meal Series as a rule (MealSeriesRule), with its id and when it was
// created, in no order; only `seriesId` if given. Read in a few queries
// however many series there are.
export async function listMealSeriesRules(
  db: Db,
  seriesId?: string,
): Promise<SeriesWithRule[]> {
  const series = await db
    .select({ id: mealSeries.id, mealTypeId: mealSeries.mealTypeId, createdAt: mealSeries.createdAt })
    .from(mealSeries)
    .where(seriesId === undefined ? undefined : eq(mealSeries.id, seriesId));
  if (series.length === 0) return [];
  const ids = series.map((one) => one.id);
  const [versions, slots, deleted] = await Promise.all([
    db
      .select()
      .from(mealSeriesVersions)
      .where(inArray(mealSeriesVersions.seriesId, ids))
      .orderBy(asc(mealSeriesVersions.startsOn)),
    db
      .select({ versionId: seriesVersionSlots.versionId, slotCategoryId: seriesVersionSlots.slotCategoryId })
      .from(seriesVersionSlots)
      .innerJoin(mealSeriesVersions, eq(seriesVersionSlots.versionId, mealSeriesVersions.id))
      .where(inArray(mealSeriesVersions.seriesId, ids))
      .orderBy(asc(seriesVersionSlots.position)),
    db
      .select({ seriesId: deletedRepeats.seriesId, date: deletedRepeats.date })
      .from(deletedRepeats)
      .where(inArray(deletedRepeats.seriesId, ids))
      .orderBy(asc(deletedRepeats.date)),
  ]);
  return series.map(({ id, mealTypeId, createdAt }) => ({
    id,
    mealTypeId,
    createdAt,
    versions: versions
      .filter((version) => version.seriesId === id)
      .map(({ id: versionId, startsOn, weekdays, hour, name, untracked }) => ({
        startsOn,
        weekdays,
        hour: hour.slice(0, 5),
        name,
        untracked,
        slotCategoryIds: slots.filter((slot) => slot.versionId === versionId).map((slot) => slot.slotCategoryId),
      })),
    deleted: deleted.filter((mark) => mark.seriesId === id).map((mark) => mark.date),
  }));
}

// A calculated repeat as the planner shows a Meal, with its Meal Type's Meal
// Priority, which Projected Stock and Suggestions order Meals by.
export type CalculatedRepeat = Meal & { priority: number };

// Every series' calculated repeats from `from` to `to`, both included, in no
// order (core's repeatDates). Only `seriesId`'s if given. Each is the version of its series in force that
// day, Planned, every slot empty, with made-up ids (core's repeatId and
// repeatSlotId). A day the series has a stored Meal on has none, so no day
// shows both. Nothing is written.
export async function listCalculatedRepeats(
  db: Db,
  from: string,
  to: string,
  seriesId?: string,
): Promise<CalculatedRepeat[]> {
  const rules = await listMealSeriesRules(db, seriesId);
  if (rules.length === 0) return [];
  const ids = rules.map((rule) => rule.id);
  const categoryIds = [...new Set(rules.flatMap((rule) => rule.versions.flatMap((version) => version.slotCategoryIds)))];
  const [stored, types, categories] = await Promise.all([
    db
      .select({ seriesId: meals.seriesId, date: meals.date })
      .from(meals)
      .where(and(inArray(meals.seriesId, ids), lte(meals.date, to), gte(meals.date, from))),
    db
      .select({
        id: mealTypes.id,
        priority: mealTypes.priority,
        mealType: {
          seedKey: mealTypes.seedKey,
          name: mealTypes.name,
          allowsLeftovers: mealTypes.allowsLeftovers,
          archived: sql<boolean>`${mealTypes.archivedAt} is not null`,
        },
      })
      .from(mealTypes)
      .where(inArray(mealTypes.id, [...new Set(rules.map((rule) => rule.mealTypeId))])),
    categoryIds.length === 0
      ? []
      : db
          .select({
            id: foodCategories.id,
            seedKey: foodCategories.seedKey,
            name: foodCategories.name,
            archived: sql<boolean>`${foodCategories.archivedAt} is not null`,
          })
          .from(foodCategories)
          .where(inArray(foodCategories.id, categoryIds)),
  ]);
  const categoryById = new Map(categories.map(({ id, ...category }) => [id, category]));
  return rules.flatMap((rule) => {
    const { priority, mealType } = types.find((type) => type.id === rule.mealTypeId)!;
    const dates = repeatDates(
      {
        ...rule,
        stored: stored.filter((row) => row.seriesId === rule.id).map((row) => row.date),
        archived: mealType.archived,
      },
      from,
      to,
    );
    const ticking = rule.versions.filter((one) => one.weekdays.length > 0).at(-1);
    return dates.map((date): CalculatedRepeat => {
      const version = versionInForce(rule.versions, date)!;
      const id = repeatId(rule.id, date);
      return {
        id,
        // Ties at one hour go to the Meal created first (core's sortMeals): a
        // repeat counts as created with its series.
        createdAt: rule.createdAt,
        date,
        hour: version.hour,
        name: version.name,
        mealTypeId: rule.mealTypeId,
        status: "planned",
        untracked: version.untracked,
        repeats: ticking?.weekdays ?? null,
        series: { startedOn: rule.versions[0]!.startsOn, ended: rule.versions.at(-1)!.weekdays.length === 0 },
        mealType,
        priority,
        slots: version.slotCategoryIds.map((slotCategoryId, position) => ({
          id: repeatSlotId(id, position),
          slotCategoryId,
          slotCategory: categoryById.get(slotCategoryId)!,
          content: "empty",
        })),
      };
    });
  });
}

// The series' versions, first to last.
async function seriesVersions(db: Db, seriesId: string): Promise<Version[]> {
  return db
    .select()
    .from(mealSeriesVersions)
    .where(eq(mealSeriesVersions.seriesId, seriesId))
    .orderBy(asc(mealSeriesVersions.startsOn));
}

async function versionSlots(db: Db, versionId: string): Promise<VersionSlot[]> {
  return db
    .select({ seriesSlotId: seriesVersionSlots.seriesSlotId, slotCategoryId: seriesVersionSlots.slotCategoryId })
    .from(seriesVersionSlots)
    .where(eq(seriesVersionSlots.versionId, versionId))
    .orderBy(asc(seriesVersionSlots.position));
}

// Writes the series' version from `startsOn` with `settings`, its days
// Monday first, and `slots`, replacing one already starting that day (one
// per series and day).
async function writeVersion(
  db: Db,
  seriesId: string,
  startsOn: string,
  settings: Settings,
  slots: readonly VersionSlot[],
): Promise<void> {
  const values = { ...settings, weekdays: mondayFirst(settings.weekdays) };
  const [version] = await db
    .insert(mealSeriesVersions)
    .values({ seriesId, startsOn, ...values })
    .onConflictDoUpdate({ target: [mealSeriesVersions.seriesId, mealSeriesVersions.startsOn], set: values })
    .returning({ id: mealSeriesVersions.id });
  await setVersionSlots(db, version!.id, slots);
}

const mondayFirst = (weekdays: readonly Weekday[]): Weekday[] => [...weekdays].sort((a, b) => a - b);

async function setVersionSlots(db: Db, versionId: string, slots: readonly VersionSlot[]): Promise<void> {
  await db.delete(seriesVersionSlots).where(eq(seriesVersionSlots.versionId, versionId));
  if (slots.length === 0) return;
  await db
    .insert(seriesVersionSlots)
    .values(slots.map((slot, position) => ({ versionId, ...slot, position })));
}

// The versions starting after `date`.
const laterVersions = (seriesId: string, date: string) =>
  and(eq(mealSeriesVersions.seriesId, seriesId), gt(mealSeriesVersions.startsOn, date));

// The version in force on `date` among the series' `versions`, first to
// last. A Meal of the series is never before its first version, but the
// first is taken then.
const inForceOn = (versions: readonly Version[], date: string): Version => versionInForce(versions, date) ?? versions[0]!;

// The version in force on `date`, and the versions after it.
async function versionsFrom(db: Db, seriesId: string, date: string): Promise<{ inForce: Version; later: Version[] }> {
  const versions = await seriesVersions(db, seriesId);
  const inForce = inForceOn(versions, date);
  return { inForce, later: versions.filter((version) => version.startsOn > date) };
}

// Ends the series from `date`: a version from that day with no days ticked,
// and none after it.
async function writeEndingVersion(db: Db, seriesId: string, date: string): Promise<void> {
  const { inForce } = await versionsFrom(db, seriesId, date);
  await writeVersion(db, seriesId, date, { ...settingsOf(inForce), weekdays: [] }, await versionSlots(db, inForce.id));
  await db.delete(mealSeriesVersions).where(laterVersions(seriesId, date));
}

// Whether the series has ended: its last version has no days ticked.
const hasEnded = (versions: readonly Version[]) => versions.at(-1)?.weekdays.length === 0;

// Starts a Meal Series from the Meal, which belongs to it even if its own
// weekday isn't ticked (spec "Meal Series"). Its first version starts on the
// Meal's day and copies its name, hour, Untracked and its slots' Slot
// Categories, in order, and its slots are linked to the series slots they
// were copied to. Run inside the transaction that writes the Meal, after its
// slots. Nothing if the Meal is gone or already in a series.
export async function startMealSeries(db: Db, mealId: string, weekdays: readonly Weekday[]): Promise<void> {
  const [meal] = await db.select().from(meals).where(eq(meals.id, mealId));
  if (!meal || meal.seriesId !== null) return;
  const [series] = await db
    .insert(mealSeries)
    .values({ mealTypeId: meal.mealTypeId, generatedThrough: meal.date })
    .returning({ id: mealSeries.id });
  const seriesId = series!.id;
  const slots = await db
    .select({ id: mealSlots.id, slotCategoryId: mealSlots.slotCategoryId })
    .from(mealSlots)
    .where(eq(mealSlots.mealId, mealId))
    .orderBy(asc(mealSlots.position));
  const layout: VersionSlot[] = [];
  for (const slot of slots) {
    const seriesSlotId = await newSeriesSlot(db, seriesId);
    await db.update(mealSlots).set({ seriesSlotId }).where(eq(mealSlots.id, slot.id));
    layout.push({ seriesSlotId, slotCategoryId: slot.slotCategoryId });
  }
  const { hour, name, untracked } = meal;
  await writeVersion(db, seriesId, meal.date, { weekdays: [...weekdays], hour, name, untracked }, layout);
  await db.update(meals).set({ seriesId }).where(eq(meals.id, mealId));
}

async function newSeriesSlot(db: Db, seriesId: string): Promise<string> {
  const [slot] = await db.insert(mealSeriesSlots).values({ seriesId }).returning({ id: mealSeriesSlots.id });
  return slot!.id;
}

// Creates the repeats due on `today`, the viewer's date (core's
// dueRepeatDates, on the days of the series' last version), as ordinary
// Planned Meals with every slot empty, even on a day that already has a Meal
// of the same Meal Type. A series whose Meal Type is Archived creates none.
// Each series is held while its repeats are written, so two pages opened at
// once never create one twice. An ended series creates none. How many
// repeats were created.
export async function createDueRepeats(db: Db, today: string): Promise<number> {
  const due = await db
    .select({ id: mealSeries.id })
    .from(mealSeries)
    .innerJoin(mealTypes, eq(mealSeries.mealTypeId, mealTypes.id))
    .where(
      and(
        isNull(mealTypes.archivedAt),
        lt(mealSeries.generatedThrough, repeatsThrough(today)),
        // Not ended: its last version ticks some days.
        sql`(select cardinality(v.weekdays) from ${mealSeriesVersions} v where v.series_id = ${mealSeries.id} order by v.starts_on desc limit 1) > 0`,
      ),
    );
  let created = 0;
  for (const { id } of due) created += await createSeriesRepeats(db, id, today);
  return created;
}

async function createSeriesRepeats(db: Db, seriesId: string, today: string): Promise<number> {
  return db.transaction(async (tx) => {
    const [series] = await tx.select().from(mealSeries).where(eq(mealSeries.id, seriesId)).for("update");
    if (!series) return 0;
    const versions = await seriesVersions(tx, seriesId);
    const last = versions.at(-1);
    if (!last || hasEnded(versions)) return 0;
    const { dates, through } = dueRepeatDates({ weekdays: last.weekdays, generatedThrough: series.generatedThrough }, today);
    if (through === series.generatedThrough) return 0;
    const created = await insertRepeats(tx, series, dates);
    await tx.update(mealSeries).set({ generatedThrough: through }).where(eq(mealSeries.id, seriesId));
    return created;
  });
}

// Writes the series' repeats on `dates` as ordinary Planned Meals copying
// the version in force that day: its name, hour, Untracked and slots' Slot
// Categories, in order, every slot empty and linked to the series slot it
// was copied from. A day the series already has a Meal on keeps it. How many
// repeats were written.
async function insertRepeats(
  db: Db,
  series: Pick<typeof mealSeries.$inferSelect, "id" | "mealTypeId">,
  dates: readonly string[],
): Promise<number> {
  if (dates.length === 0) return 0;
  let written = 0;
  const versions = await seriesVersions(db, series.id);
  for (const date of dates) if ((await insertRepeat(db, series, versions, date)) !== null) written += 1;
  return written;
}

// Writes the series' repeat on `date` as insertRepeats does, given the
// series' `versions`; its id, or null if the series already has a Meal that
// day.
async function insertRepeat(
  db: Db,
  series: Pick<typeof mealSeries.$inferSelect, "id" | "mealTypeId">,
  versions: readonly Version[],
  date: string,
): Promise<string | null> {
  const version = inForceOn(versions, date);
  const [meal] = await db
    .insert(meals)
    .values({
      date,
      hour: version.hour,
      name: version.name,
      mealTypeId: series.mealTypeId,
      untracked: version.untracked,
      seriesId: series.id,
    })
    .onConflictDoNothing({ target: [meals.seriesId, meals.date] })
    .returning({ id: meals.id });
  if (!meal) return null;
  const slots = await versionSlots(db, version.id);
  if (slots.length > 0) {
    await db.insert(mealSlots).values(
      slots.map((slot, position) => ({
        mealId: meal.id,
        slotCategoryId: slot.slotCategoryId,
        position,
        seriesSlotId: slot.seriesSlotId,
      })),
    );
  }
  return meal.id;
}

// Changes a Meal Series' days from one of its Meals, dated `date`, as
// "Repeat on" was saved on `today`, the viewer's date (core's
// repeatOnChange, against the days of the series' last version, which its
// Meals show): unless they are the same, the series
// takes the days from `date` on, in a version from that day and every later
// one; later Planned repeats on newly unticked days are deleted, and repeats
// are added on newly ticked days, unless its Meal Type is Archived, as no new
// repeats come then. Every other repeat stays as it is, even one changed on
// its own. Unticking every day deletes every later Planned repeat and ends
// the series from `date`; the Meal itself leaves it, so it no longer
// repeats, and the series goes once nothing is left of it
// (removeEmptyMealSeries). An ended series changes nothing. Earlier,
// Confirmed and Skipped Meals never change. Run inside a transaction holding
// the series (lockMealSeries).
export async function changeRepeatOn(
  db: Db,
  { id: mealId, seriesId, date }: { id: string; seriesId: string; date: string },
  weekdays: readonly Weekday[],
  today: string,
): Promise<void> {
  const [series] = await db.select().from(mealSeries).where(eq(mealSeries.id, seriesId));
  if (!series) return;
  const versions = await seriesVersions(db, seriesId);
  if (hasEnded(versions)) return;
  const change = repeatOnChange(
    { weekdays: versions.at(-1)!.weekdays, generatedThrough: series.generatedThrough },
    weekdays,
    date,
    today,
  );
  const later = and(eq(meals.seriesId, seriesId), eq(meals.status, "planned"), gt(meals.date, date));
  if (change.kind === "end") {
    await db.delete(meals).where(later);
    await writeEndingVersion(db, seriesId, date);
    await db.update(mealSlots).set({ seriesSlotId: null }).where(eq(mealSlots.mealId, mealId));
    await db.update(meals).set({ seriesId: null }).where(eq(meals.id, mealId));
    await removeEmptyMealSeries(db, seriesId);
    return;
  }
  if (change.kind === "unchanged") return;
  await recordWeekdays(db, seriesId, date, weekdays);
  if (change.removed.length > 0) {
    const repeats = await db.select({ id: meals.id, date: meals.date }).from(meals).where(later);
    const gone = repeats.filter((repeat) => change.removed.includes(weekdayOf(repeat.date))).map((repeat) => repeat.id);
    if (gone.length > 0) await db.delete(meals).where(inArray(meals.id, gone));
  }
  const [mealType] = await db
    .select({ archivedAt: mealTypes.archivedAt })
    .from(mealTypes)
    .where(eq(mealTypes.id, series.mealTypeId));
  if (mealType && !mealType.archivedAt) await insertRepeats(db, series, change.addedDates);
}

// The series repeats on `weekdays` from `date` on: a version from that day,
// copying the one in force then, and every later version take them. Nothing
// is written if they already repeat on them from `date` on.
async function recordWeekdays(db: Db, seriesId: string, date: string, weekdays: readonly Weekday[]): Promise<void> {
  const { inForce, later } = await versionsFrom(db, seriesId, date);
  const ticksWeekdays = (version: Version) =>
    version.weekdays.length === weekdays.length && weekdays.every((day) => version.weekdays.includes(day));
  if (ticksWeekdays(inForce) && later.every(ticksWeekdays)) return;
  await writeVersion(db, seriesId, date, { ...settingsOf(inForce), weekdays: [...weekdays] }, await versionSlots(db, inForce.id));
  await db
    .update(mealSeriesVersions)
    .set({ weekdays: mondayFirst(weekdays) })
    .where(laterVersions(seriesId, date));
}

// Ends a Meal Series from one of its Meals or calculated repeats, dated
// `date`: it and every later Planned Meal of the series are deleted, and
// the series has a version from its day with no days ticked, so it creates
// no new repeats. Earlier, Confirmed and Skipped Meals keep it, and its
// "Repeats" label. Run inside a transaction
// holding the series (lockMealSeries).
export async function endMealSeries(db: Db, { seriesId, date }: RepeatRef): Promise<void> {
  await db
    .delete(meals)
    .where(and(eq(meals.seriesId, seriesId), eq(meals.status, "planned"), gte(meals.date, date)));
  await writeEndingVersion(db, seriesId, date);
}

// Marks the series' repeat on `date` as deleted on its own ("only this
// one"), so it never repeats on that day again.
export async function markRepeatDeleted(db: Db, seriesId: string, date: string): Promise<void> {
  await db.insert(deletedRepeats).values({ seriesId, date }).onConflictDoNothing();
}

// Changes a Meal Series from one of its Meals, as saved with `changes`: the
// series takes its hour, name, Untracked and slots from the Meal's day on, in
// a version from that day (keeping the days of the one in force then) and
// every later version, so its new repeats copy them, and it and every later
// Planned Meal of the series are rewritten to match, even ones changed on
// their own (ADR 0004). Earlier, Confirmed and Skipped Meals never change.
// Run inside a transaction holding the series (lockMealSeries), after the
// Meal's own slots are written.
export async function rewriteMealSeries(
  db: Db,
  meal: { id: string; seriesId: string; date: string },
  changes: MealChanges,
): Promise<void> {
  await db
    .update(meals)
    .set(changes)
    .where(
      and(
        eq(meals.seriesId, meal.seriesId),
        eq(meals.status, "planned"),
        or(eq(meals.id, meal.id), gt(meals.date, meal.date)),
      ),
    );
  const layout = await copySlotsToSeries(db, meal);
  const { inForce, later } = await versionsFrom(db, meal.seriesId, meal.date);
  await writeVersion(db, meal.seriesId, meal.date, { ...changes, weekdays: inForce.weekdays }, layout);
  for (const version of later) {
    await db.update(mealSeriesVersions).set(changes).where(eq(mealSeriesVersions.id, version.id));
    await setVersionSlots(db, version.id, layout);
  }
  const repeats = await db
    .select({ id: meals.id })
    .from(meals)
    .where(and(eq(meals.seriesId, meal.seriesId), eq(meals.status, "planned"), gt(meals.date, meal.date)));
  for (const repeat of repeats) await matchSlotsToSeries(db, repeat.id, layout);
}

// The series' slots made the Meal's, in its order (data-model Q5): a slot
// copied from a series slot stays that series slot, taking its new Slot
// Category and place, and a slot added to the Meal only becomes a new series
// slot, linked to it. A series slot the Meal no longer has is left out; the
// versions before the Meal's day keep it. The series' slots, in order.
async function copySlotsToSeries(db: Db, { id: mealId, seriesId }: { id: string; seriesId: string }): Promise<VersionSlot[]> {
  const slots = await db
    .select({ id: mealSlots.id, slotCategoryId: mealSlots.slotCategoryId, seriesSlotId: mealSlots.seriesSlotId })
    .from(mealSlots)
    .where(eq(mealSlots.mealId, mealId))
    .orderBy(asc(mealSlots.position));
  const layout: VersionSlot[] = [];
  for (const slot of slots) {
    let seriesSlotId = slot.seriesSlotId;
    if (seriesSlotId === null) {
      seriesSlotId = await newSeriesSlot(db, seriesId);
      await db.update(mealSlots).set({ seriesSlotId }).where(eq(mealSlots.id, slot.id));
    }
    layout.push({ seriesSlotId, slotCategoryId: slot.slotCategoryId });
  }
  return layout;
}

// A repeat's slots made the series' `layout`, in its order: a slot keeps its
// food while the series slot it was copied from is still there, whatever its
// place, and takes that series slot's Slot Category; a series slot it has
// none of comes empty; any other slot, added to it only or copied from a
// series slot now gone, goes with its food. Every slot steps aside to a
// negative position first, as the unique (meal, position) index is checked
// row by row.
async function matchSlotsToSeries(db: Db, mealId: string, layout: readonly VersionSlot[]): Promise<void> {
  const ofMeal = eq(mealSlots.mealId, mealId);
  const linked = layout.map((slot) => slot.seriesSlotId);
  await db
    .delete(mealSlots)
    .where(
      and(
        ofMeal,
        linked.length > 0
          ? or(isNull(mealSlots.seriesSlotId), notInArray(mealSlots.seriesSlotId, linked))
          : undefined,
      ),
    );
  await db.update(mealSlots).set({ position: sql`-1 - ${mealSlots.position}` }).where(ofMeal);
  const kept = await db
    .select({ id: mealSlots.id, seriesSlotId: mealSlots.seriesSlotId })
    .from(mealSlots)
    .where(ofMeal);
  for (const [position, { seriesSlotId, slotCategoryId }] of layout.entries()) {
    const slot = kept.find((one) => one.seriesSlotId === seriesSlotId);
    if (slot) {
      await db.update(mealSlots).set({ slotCategoryId, position }).where(eq(mealSlots.id, slot.id));
    } else {
      await db.insert(mealSlots).values({ mealId, slotCategoryId, position, seriesSlotId });
    }
  }
}

// Held while its Meals are deleted or rewritten, so repeats can't be
// created meanwhile.
export async function lockMealSeries(db: Db, seriesId: string): Promise<void> {
  await db.select({ id: mealSeries.id }).from(mealSeries).where(eq(mealSeries.id, seriesId)).for("update");
}

// Deletes the Meal Series once no Meal belongs to it and it has no
// calculated repeat left (core's hasRepeatsLeft): it ended, and every day it
// repeated on before its end is deleted. Run inside a transaction holding the
// series (lockMealSeries).
export async function removeEmptyMealSeries(db: Db, seriesId: string): Promise<void> {
  const [row] = await db.select({ id: meals.id }).from(meals).where(eq(meals.seriesId, seriesId)).limit(1);
  if (row) return;
  const rule = await getMealSeriesRule(db, seriesId);
  // No row belongs to it, so none is stored.
  if (!rule || hasRepeatsLeft({ ...rule, stored: [], archived: false })) return;
  await db.delete(mealSeries).where(eq(mealSeries.id, seriesId));
}

// The id of the series' Meal on the repeat's day, if it has one. Holds the
// series first (lockMealSeries), so no row for it is written meanwhile.
export async function seriesMealOn(db: Db, { seriesId, date }: RepeatRef): Promise<string | undefined> {
  await lockMealSeries(db, seriesId);
  const [row] = await db
    .select({ id: meals.id })
    .from(meals)
    .where(and(eq(meals.seriesId, seriesId), eq(meals.date, date)));
  return row?.id;
}

// Whether the series repeats on the repeat's day with no row yet: it has a
// calculated repeat that day (listCalculatedRepeats).
export async function isCalculatedRepeat(db: Db, { seriesId, date }: RepeatRef): Promise<boolean> {
  return (await listCalculatedRepeats(db, date, date, seriesId)).length > 0;
}

// The id of the stored Meal `id` names: a stored Meal's own, or, for a
// calculated repeat's made-up id (core's repeatId), the row of the series on
// that day, written first if it has none yet, copying the version in force
// that day with every slot empty (insertRepeats). The series is held from
// then on, and the unique (series, day) index makes two actions at once on
// one repeat write one row. Null if the day has neither a row nor a
// calculated repeat. Run inside the transaction that then acts on it.
export async function storedMealId(db: Db, id: string): Promise<string | null> {
  const repeat = parseRepeatId(id);
  if (!repeat) return id;
  const stored = await seriesMealOn(db, repeat);
  if (stored !== undefined) return stored;
  if (!(await isCalculatedRepeat(db, repeat))) return null;
  const [series] = await db.select().from(mealSeries).where(eq(mealSeries.id, repeat.seriesId));
  return insertRepeat(db, series!, await seriesVersions(db, repeat.seriesId), repeat.date);
}

// The id of the stored Meal Slot `id` names: a stored slot's own, or, for
// the made-up id of a calculated repeat's slot (core's repeatSlotId), the
// slot of the series' row on that day that is the series slot at that
// position in the version in force then. The row is written first if there
// is none yet (storedMealId), so two actions at once on one repeat write one
// row, and each finds the slot it named even once another has moved it.
// Null, writing nothing, if the day has neither a row nor a calculated
// repeat, the version has no slot at that position, or the row no longer
// has that slot. Run inside the transaction that then acts on it.
export async function storedSlotId(db: Db, id: string): Promise<string | null> {
  const slot = parseRepeatSlotId(id);
  if (!slot) return id;
  // Held first, so its versions can't change meanwhile.
  await lockMealSeries(db, slot.seriesId);
  const seriesSlotId = await seriesSlotAt(db, slot);
  if (seriesSlotId === null) return null;
  const mealId = await storedMealId(db, repeatId(slot.seriesId, slot.date));
  return mealId === null ? null : rowSlotOf(db, mealId, seriesSlotId);
}

// The series slot at the position in the version in force on the day, or
// null if it has none there.
async function seriesSlotAt(db: Db, { seriesId, date, position }: RepeatSlotRef): Promise<string | null> {
  const versions = await seriesVersions(db, seriesId);
  if (versions.length === 0) return null;
  return (await versionSlots(db, inForceOn(versions, date).id))[position]?.seriesSlotId ?? null;
}

// The slot of the Meal that is the series slot, or null if it has none.
async function rowSlotOf(db: Db, mealId: string, seriesSlotId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: mealSlots.id })
    .from(mealSlots)
    .where(and(eq(mealSlots.mealId, mealId), eq(mealSlots.seriesSlotId, seriesSlotId)));
  return row?.id ?? null;
}

// The stored slot the made-up id of a calculated repeat's slot names
// (storedSlotId), read without writing: undefined while its day has no row
// yet, null if the row no longer has that slot.
export async function storedSlotIfAny(db: Db, slot: RepeatSlotRef): Promise<string | null | undefined> {
  const [row] = await db
    .select({ id: meals.id })
    .from(meals)
    .where(and(eq(meals.seriesId, slot.seriesId), eq(meals.date, slot.date)));
  if (!row) return undefined;
  const seriesSlotId = await seriesSlotAt(db, slot);
  return seriesSlotId === null ? null : rowSlotOf(db, row.id, seriesSlotId);
}

// A calculated repeat's slot: its repeat and its position.
type RepeatSlotRef = RepeatRef & { position: number };

// Deletes a calculated repeat, which has no row: "this" writes a deleted
// mark on its day, so it never repeats then again; "following" ends the
// series from its day (endMealSeries). The series goes if nothing is left of
// it. Nothing if the day is not a calculated repeat. Run inside a transaction
// holding the series (seriesMealOn).
export async function deleteCalculatedRepeat(db: Db, repeat: RepeatRef, scope: SeriesScope): Promise<void> {
  if (!(await isCalculatedRepeat(db, repeat))) return;
  if (scope === "following") await endMealSeries(db, repeat);
  else await markRepeatDeleted(db, repeat.seriesId, repeat.date);
  await removeEmptyMealSeries(db, repeat.seriesId);
}
