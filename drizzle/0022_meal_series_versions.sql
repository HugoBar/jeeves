-- Meal Series made before dated versions have none to read their settings from, and no data is carried over (nothing released yet): they go, their Meals stay as Meals of no series.
DELETE FROM "layout_slots" WHERE "template_id" IS NULL;--> statement-breakpoint
DELETE FROM "meal_series";--> statement-breakpoint
CREATE TABLE "deleted_repeats" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"series_id" uuid NOT NULL,
	"date" date NOT NULL,
	CONSTRAINT "deleted_repeats_series_id_date_pk" PRIMARY KEY("series_id","date")
);
--> statement-breakpoint
CREATE TABLE "meal_series_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"series_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "series_version_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version_id" uuid NOT NULL,
	"series_slot_id" uuid NOT NULL,
	"slot_category_id" uuid NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meal_series_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"series_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"weekdays" smallint[] NOT NULL,
	"hour" time(0) NOT NULL,
	"name" text,
	"untracked" boolean DEFAULT false NOT NULL,
	CONSTRAINT "meal_series_versions_weekdays" CHECK ("meal_series_versions"."weekdays" <@ array[1,2,3,4,5,6,7]::smallint[])
);
--> statement-breakpoint
ALTER TABLE "layout_slots" DROP CONSTRAINT "layout_slots_one_owner";--> statement-breakpoint
ALTER TABLE "meal_series" DROP CONSTRAINT "meal_series_weekdays";--> statement-breakpoint
ALTER TABLE "layout_slots" DROP CONSTRAINT "layout_slots_series_id_meal_series_id_fk";
--> statement-breakpoint
ALTER TABLE "meal_slots" DROP CONSTRAINT "meal_slots_layout_slot_id_layout_slots_id_fk";
--> statement-breakpoint
DROP INDEX "layout_slots_series_id_position";--> statement-breakpoint
DROP INDEX "meal_slots_layout_slot_id";--> statement-breakpoint
DROP INDEX "meals_series_id";--> statement-breakpoint
ALTER TABLE "layout_slots" ALTER COLUMN "template_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "deleted_repeats" ADD CONSTRAINT "deleted_repeats_series_id_meal_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."meal_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meal_series_slots" ADD CONSTRAINT "meal_series_slots_series_id_meal_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."meal_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "series_version_slots" ADD CONSTRAINT "series_version_slots_version_id_meal_series_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."meal_series_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "series_version_slots" ADD CONSTRAINT "series_version_slots_series_slot_id_meal_series_slots_id_fk" FOREIGN KEY ("series_slot_id") REFERENCES "public"."meal_series_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "series_version_slots" ADD CONSTRAINT "series_version_slots_slot_category_id_food_categories_id_fk" FOREIGN KEY ("slot_category_id") REFERENCES "public"."food_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meal_series_versions" ADD CONSTRAINT "meal_series_versions_series_id_meal_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."meal_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meal_series_slots_series_id" ON "meal_series_slots" USING btree ("series_id");--> statement-breakpoint
CREATE UNIQUE INDEX "series_version_slots_version_id_position" ON "series_version_slots" USING btree ("version_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "series_version_slots_version_id_series_slot_id" ON "series_version_slots" USING btree ("version_id","series_slot_id");--> statement-breakpoint
CREATE INDEX "series_version_slots_series_slot_id" ON "series_version_slots" USING btree ("series_slot_id");--> statement-breakpoint
CREATE INDEX "series_version_slots_slot_category_id" ON "series_version_slots" USING btree ("slot_category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meal_series_versions_series_id_starts_on" ON "meal_series_versions" USING btree ("series_id","starts_on");--> statement-breakpoint
CREATE UNIQUE INDEX "meals_series_id_date" ON "meals" USING btree ("series_id","date");--> statement-breakpoint
ALTER TABLE "layout_slots" DROP COLUMN "series_id";--> statement-breakpoint
ALTER TABLE "meal_series" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "meal_series" DROP COLUMN "hour";--> statement-breakpoint
ALTER TABLE "meal_series" DROP COLUMN "untracked";--> statement-breakpoint
ALTER TABLE "meal_series" DROP COLUMN "weekdays";--> statement-breakpoint
ALTER TABLE "meal_series" DROP COLUMN "ended_at";--> statement-breakpoint
ALTER TABLE "meal_slots" DROP COLUMN "layout_slot_id";