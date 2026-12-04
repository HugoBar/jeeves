// Drizzle table definitions. Tables are added by the tickets that need them;
// the full V1 list is in docs/v1/data-model.md.
import { sql } from "drizzle-orm";
import type { CategorySeedKey } from "@/core/food-categories";
import { AMOUNT_COLUMN, DENSITY_COLUMN } from "@/core/amounts";
import type { Weekday } from "@/core/meal-series";
import type { MealTypeSeedKey } from "@/core/meal-types";
import { MEAL_SLOT_CONTENTS, MEAL_STATUSES } from "@/core/meals";
import { CATEGORY_OVERRIDE_MODES } from "@/core/recipes";
import { SHOPPING_LIST_SOURCES } from "@/core/shopping-list";
import { STOCK_MOVEMENT_TYPES } from "@/core/stock";
import { DEFAULT_UNITS, RECIPE_UNITS } from "@/core/units";
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const foodCategoryKind = pgEnum("food_category_kind", ["role", "kind"]);

export const defaultUnit = pgEnum("default_unit", DEFAULT_UNITS);

const amount = (name: string) => numeric(name, { ...AMOUNT_COLUMN, mode: "number" });

// `stock` and `stock_suspect` change only together with a Stock Movement
// (ADR 0003). Names are unique, ignoring case, among non-Archived Products, so
// a removed Product's name can be reused.
export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    name: text("name").notNull(),
    defaultUnit: defaultUnit("default_unit").notNull(),
    density: numeric("density", { ...DENSITY_COLUMN, mode: "number" }),
    packSizeName: text("pack_size_name"),
    packSizeAmount: amount("pack_size_amount"),
    stock: amount("stock").notNull().default(0),
    stockSuspect: boolean("stock_suspect").notNull().default(false),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "products_pack_size_both_or_neither",
      sql`(${table.packSizeName} is null) = (${table.packSizeAmount} is null)`,
    ),
    uniqueIndex("products_name_unique")
      .on(sql`lower(${table.name})`)
      .where(sql`${table.archivedAt} is null`),
  ],
);

// Tables that reference a category must use ON DELETE RESTRICT (data-model
// "Deletes"), never CASCADE: removing a referenced category relies on that
// error to Archive it instead.
export const foodCategories = pgTable(
  "food_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    seedKey: text("seed_key").$type<CategorySeedKey>().unique(),
    name: text("name"),
    kind: foodCategoryKind("kind").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    check("food_categories_seed_key_or_name", sql`${table.seedKey} is not null or ${table.name} is not null`),
  ],
);

// A Product's links go with it when it is hard deleted; a category in use
// cannot be deleted, so removing it Archives it and the link is kept.
export const productFoodCategories = pgTable(
  "product_food_categories",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => foodCategories.id, { onDelete: "restrict" }),
  },
  (table) => [primaryKey({ columns: [table.productId, table.categoryId] })],
);

export const stockMovementType = pgEnum("stock_movement_type", STOCK_MOVEMENT_TYPES);

// Every change to a Product's Stock, the true record of it (ADR 0003). A
// Product with movements can never be hard deleted, only Archived. A
// Confirmation or Reopen links to its Meal (data-model T6, Q12); removing a
// Reopened Meal keeps its movements in the Product's history, unlinked.
// `clamped` records a deduction that clamped at 0, setting the flag, so a
// Reopen can tell whether its Confirmation was what set it.
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    type: stockMovementType("type").notNull(),
    delta: amount("delta").notNull(),
    resultingQuantity: amount("resulting_quantity").notNull(),
    mealId: uuid("meal_id").references(() => meals.id, { onDelete: "set null" }),
    clamped: boolean("clamped").notNull().default(false),
  },
  (table) => [
    index("stock_movements_product_id_created_at").on(table.productId, table.createdAt),
    index("stock_movements_meal_id").on(table.mealId),
  ],
);

// Portions are whole numbers (data-model T4), and so is prep time, in
// minutes.
export const recipes = pgTable(
  "recipes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    name: text("name").notNull(),
    portions: integer("portions").notNull(),
    // Markdown.
    steps: text("steps").notNull(),
    prepTimeMinutes: integer("prep_time_minutes").notNull(),
    sourceUrl: text("source_url"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    check("recipes_portions_above_zero", sql`${table.portions} > 0`),
    check("recipes_prep_time_above_zero", sql`${table.prepTimeMinutes} > 0`),
  ],
);

export const recipeUnit = pgEnum("recipe_unit", RECIPE_UNITS);

// A Recipe's Ingredients go with it when it is hard deleted; a Product used by
// one cannot be deleted, so removing it Archives it and the Ingredient keeps
// it. `position` keeps the order entered (data-model T5).
export const ingredients = pgTable(
  "ingredients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    amount: amount("amount").notNull(),
    unit: recipeUnit("unit").notNull(),
    minor: boolean("minor").notNull().default(false),
    position: integer("position").notNull(),
  },
  (table) => [
    check("ingredients_amount_above_zero", sql`${table.amount} > 0`),
    uniqueIndex("ingredients_recipe_id_position").on(table.recipeId, table.position),
    index("ingredients_product_id").on(table.productId),
  ],
);

export const categoryOverrideMode = pgEnum("category_override_mode", CATEGORY_OVERRIDE_MODES);

// A Recipe's Food Category overrides go with it when it is hard deleted; a
// category one uses cannot be deleted, so removing it Archives it and the
// override is kept, though ignored.
export const recipeCategoryOverrides = pgTable(
  "recipe_category_overrides",
  {
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => foodCategories.id, { onDelete: "restrict" }),
    mode: categoryOverrideMode("mode").notNull(),
  },
  (table) => [primaryKey({ columns: [table.recipeId, table.categoryId] })],
);

// Seeded ones are stored by key and renamed like Food Categories (data-model
// Q7). Several Meal Types can share a Meal Priority. Tables that reference a
// Meal Type must use ON DELETE RESTRICT, never CASCADE: removing a referenced
// one relies on that error to Archive it instead.
export const mealTypes = pgTable(
  "meal_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    seedKey: text("seed_key").$type<MealTypeSeedKey>().unique(),
    name: text("name"),
    priority: integer("priority").notNull(),
    allowsLeftovers: boolean("allows_leftovers").notNull().default(false),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    check("meal_types_seed_key_or_name", sql`${table.seedKey} is not null or ${table.name} is not null`),
    check("meal_types_priority_above_zero", sql`${table.priority} > 0`),
  ],
);

// Only a shortcut for creating a Meal: Meals copy from it and keep no link
// (data-model Q5), so deleting one is a plain hard delete. A Meal Type a
// template uses cannot be deleted, so removing it Archives it and the template
// keeps it.
export const mealTemplates = pgTable(
  "meal_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    name: text("name").notNull(),
    hour: time("hour", { precision: 0 }).notNull(),
    mealTypeId: uuid("meal_type_id")
      .notNull()
      .references(() => mealTypes.id, { onDelete: "restrict" }),
  },
  (table) => [index("meal_templates_meal_type_id").on(table.mealTypeId)],
);

// Meals repeating on chosen weekdays (spec "Meal Series", data-model Q5),
// stored as a rule: the series keeps only what never changes, its Meal Type,
// and its settings are dated versions (`meal_series_versions`). A Meal Type a
// series uses cannot be deleted, so removing it Archives it, and the series
// then has no new repeats. Until repeats are only calculated, each repeat is
// also created ahead of time as an ordinary Meal (ADR 0004):
// `generated_through` is the last day they were created through, first the
// starting Meal's day; it only moves forward. It is deleted once no Meal
// belongs to it and it has no calculated repeat left.
export const mealSeries = pgTable(
  "meal_series",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    mealTypeId: uuid("meal_type_id")
      .notNull()
      .references(() => mealTypes.id, { onDelete: "restrict" }),
    generatedThrough: date("generated_through", { mode: "string" }).notNull(),
  },
  (table) => [index("meal_series_meal_type_id").on(table.mealTypeId)],
);

// A Meal Series' settings from `starts_on` on, until a later version starts:
// the latest one starting on or before a day is the one in force that day
// (core's versionInForce). The first starts on the starting Meal's day; each
// change from a Meal adds one from its day, and a second change from the same
// day replaces it. `weekdays` run 1 (Monday) to 7 (Sunday); none ticked ends
// the series from that day. Its slots are `series_version_slots`.
export const mealSeriesVersions = pgTable(
  "meal_series_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => mealSeries.id, { onDelete: "cascade" }),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    weekdays: smallint("weekdays").array().$type<Weekday[]>().notNull(),
    hour: time("hour", { precision: 0 }).notNull(),
    name: text("name"),
    untracked: boolean("untracked").notNull().default(false),
  },
  (table) => [
    check("meal_series_versions_weekdays", sql`${table.weekdays} <@ array[1,2,3,4,5,6,7]::smallint[]`),
    uniqueIndex("meal_series_versions_series_id_starts_on").on(table.seriesId, table.startsOn),
  ],
);

// One slot of a Meal Series, kept across its versions while they have it: a
// Meal's slot copied from it links to it, so "this and all following" keeps
// the food in a slot whose series slot is still there, whatever its place
// (data-model Q5).
export const mealSeriesSlots = pgTable(
  "meal_series_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => mealSeries.id, { onDelete: "cascade" }),
  },
  (table) => [index("meal_series_slots_series_id").on(table.seriesId)],
);

// A version's slots, each a series slot with its Slot Category and place,
// never food. They go with the version; a category one uses cannot be
// deleted, so removing it Archives it and the slot keeps it. `position` keeps
// the order (data-model T5).
export const seriesVersionSlots = pgTable(
  "series_version_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => mealSeriesVersions.id, { onDelete: "cascade" }),
    seriesSlotId: uuid("series_slot_id")
      .notNull()
      .references(() => mealSeriesSlots.id, { onDelete: "cascade" }),
    slotCategoryId: uuid("slot_category_id")
      .notNull()
      .references(() => foodCategories.id, { onDelete: "restrict" }),
    position: integer("position").notNull(),
  },
  (table) => [
    uniqueIndex("series_version_slots_version_id_position").on(table.versionId, table.position),
    uniqueIndex("series_version_slots_version_id_series_slot_id").on(table.versionId, table.seriesSlotId),
    index("series_version_slots_series_slot_id").on(table.seriesSlotId),
    index("series_version_slots_slot_category_id").on(table.slotCategoryId),
  ],
);

// A repeat of a Meal Series deleted on its own ("only this one"): the series
// never repeats on that day again. One per series and day.
export const deletedRepeats = pgTable(
  "deleted_repeats",
  {
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => mealSeries.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.seriesId, table.date] })],
);

// A Meal Template's slots, each only a Slot Category, never food (data-model
// Q5). They go with the template when it is deleted; a category one uses
// cannot be deleted, so removing it Archives it and the slot keeps it.
// `position` keeps the order entered (data-model T5).
export const layoutSlots = pgTable(
  "layout_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => mealTemplates.id, { onDelete: "cascade" }),
    slotCategoryId: uuid("slot_category_id")
      .notNull()
      .references(() => foodCategories.id, { onDelete: "restrict" }),
    position: integer("position").notNull(),
  },
  (table) => [
    uniqueIndex("layout_slots_template_id_position").on(table.templateId, table.position),
    index("layout_slots_slot_category_id").on(table.slotCategoryId),
  ],
);

export const mealStatus = pgEnum("meal_status", MEAL_STATUSES);

// One Meal Type eaten on one day. Unconfirmed is never stored: it is a Planned
// Meal whose day has passed (data-model Q3). `date` and `hour` are plain
// values with no time zone (Q9). Its Meal Type never changes; one a Meal uses
// cannot be deleted, so removing it Archives it and the Meal keeps it. A day
// can have several Meals of one Meal Type, so there is no unique
// (date, meal_type_id). A Meal of a Meal Series, its starting Meal or a
// repeat, links to it; the link is dropped if the series goes. A series has
// at most one Meal per day, so two actions on the same repeat at once can
// only write one row. A Confirmed Meal cannot be removed: it must be
// Reopened first.
export const meals = pgTable(
  "meals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    date: date("date", { mode: "string" }).notNull(),
    hour: time("hour", { precision: 0 }).notNull(),
    mealTypeId: uuid("meal_type_id")
      .notNull()
      .references(() => mealTypes.id, { onDelete: "restrict" }),
    name: text("name"),
    status: mealStatus("status").notNull().default("planned"),
    untracked: boolean("untracked").notNull().default(false),
    seriesId: uuid("series_id").references(() => mealSeries.id, { onDelete: "set null" }),
  },
  (table) => [
    index("meals_date").on(table.date),
    index("meals_meal_type_id").on(table.mealTypeId),
    uniqueIndex("meals_series_id_date").on(table.seriesId, table.date),
  ],
);

export const mealSlotContent = pgEnum("meal_slot_content", MEAL_SLOT_CONTENTS);

// A Meal's slots, each with a Slot Category and what it holds (data-model
// Q4): CHECKs allow only the columns of its `content`, so a Recipe slot has a
// Recipe and whole Portions (T4), a Product slot a Product and a quantity in
// its Default Unit, and an empty or Leftovers slot neither. They go with the
// Meal when it is deleted; a category, Recipe or Product one uses cannot be
// deleted, so removing it Archives it and the slot keeps it. `position` keeps
// the order (data-model T5). A Meal Series' Meal links each slot to the series
// slot it was copied from, for "this and all following" (data-model Q5); a
// slot added to that Meal only has none.
export const mealSlots = pgTable(
  "meal_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    mealId: uuid("meal_id")
      .notNull()
      .references(() => meals.id, { onDelete: "cascade" }),
    slotCategoryId: uuid("slot_category_id")
      .notNull()
      .references(() => foodCategories.id, { onDelete: "restrict" }),
    position: integer("position").notNull(),
    content: mealSlotContent("content").notNull().default("empty"),
    recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "restrict" }),
    portions: integer("portions"),
    productId: uuid("product_id").references(() => products.id, { onDelete: "restrict" }),
    quantity: amount("quantity"),
    seriesSlotId: uuid("series_slot_id").references(() => mealSeriesSlots.id, { onDelete: "set null" }),
  },
  (table) => [
    check(
      "meal_slots_recipe_columns",
      sql`(${table.recipeId} is not null) = (${table.content} = 'recipe') and (${table.portions} is not null) = (${table.content} = 'recipe')`,
    ),
    check(
      "meal_slots_product_columns",
      sql`(${table.productId} is not null) = (${table.content} = 'product') and (${table.quantity} is not null) = (${table.content} = 'product')`,
    ),
    check("meal_slots_portions_above_zero", sql`${table.portions} > 0`),
    check("meal_slots_quantity_above_zero", sql`${table.quantity} > 0`),
    uniqueIndex("meal_slots_meal_id_position").on(table.mealId, table.position),
    index("meal_slots_slot_category_id").on(table.slotCategoryId),
    index("meal_slots_recipe_id").on(table.recipeId),
    index("meal_slots_product_id").on(table.productId),
    index("meal_slots_series_slot_id").on(table.seriesSlotId),
  ],
);

export const shoppingListSource = pgEnum("shopping_list_source", SHOPPING_LIST_SOURCES);

// The one current Shopping List, with no history (data-model T7). A Product
// has at most one unticked item, so Generate has one item to make or resize;
// it can also have ticked ones beside it. `quantity` is in the Product's Default Unit, worked out
// when the item is made; an item added by hand may have none. Ticked means
// bought, and never changes Stock. A Product on the list cannot be deleted,
// so removing it Archives it.
export const shoppingListItems = pgTable(
  "shopping_list_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    quantity: amount("quantity"),
    source: shoppingListSource("source").notNull(),
    ticked: boolean("ticked").notNull().default(false),
  },
  (table) => [
    uniqueIndex("shopping_list_items_unticked_product_id")
      .on(table.productId)
      .where(sql`not ${table.ticked}`),
    index("shopping_list_items_product_id").on(table.productId),
    check("shopping_list_items_quantity_above_zero", sql`${table.quantity} > 0`),
  ],
);
