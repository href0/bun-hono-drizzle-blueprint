-- Structure as generated, with ADD COLUMN split: nullable first, NOT NULL once every row has an owner.
-- Stop the old version first: it inserts projects without an owner, which NOT NULL refuses. A table of
-- your own that must stay in service takes two releases (docs/standards/database.md, section 4).
-- IF NOT EXISTS: the column may already be there, added and filled by hand as the error below asks.
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "owner_id" uuid;--> statement-breakpoint
-- Data (hand-written, D108): the owner is the user who created the project (created_by = user:<id>).
-- A project nobody signed in for (created_by = system, …) has no owner to guess: the migration stops,
-- changes nothing, and says what to do.
UPDATE "projects" SET "owner_id" = "users"."id"
FROM "users"
WHERE "projects"."owner_id" IS NULL AND "projects"."created_by" = 'user:' || "users"."id"::text;--> statement-breakpoint
DO $$
DECLARE
	ownerless bigint;
	examples text;
	problem text;
BEGIN
	SELECT count(*) INTO ownerless FROM "projects" WHERE "owner_id" IS NULL;
	IF ownerless > 0 THEN
		SELECT string_agg(format('%s (created_by %s)', "id", "created_by"), ', ') INTO examples
		FROM (SELECT "id", "created_by" FROM "projects" WHERE "owner_id" IS NULL ORDER BY "id" LIMIT 5) AS "first_rows";
		problem := format('%s project(s) have no owner: created_by names no existing user. Nothing was changed. Choose their owner, then migrate again: ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_id uuid; UPDATE projects SET owner_id = ''<user id>'' WHERE id = ''<project id>''; First rows: %s', ownerless, examples);
		-- drizzle-kit prints warnings, but ends without a word on an error: say it both ways.
		RAISE WARNING '%', problem;
		RAISE EXCEPTION '%', problem;
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "projects" ALTER COLUMN "owner_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "projects_owner_idx" ON "projects" USING btree ("owner_id");
