ALTER TABLE "files" ADD COLUMN "stored_at" timestamp with time zone;--> statement-breakpoint
-- Data (hand-written, D140): until now a row was only written once its content was stored.
UPDATE "files" SET "stored_at" = "created_at";
