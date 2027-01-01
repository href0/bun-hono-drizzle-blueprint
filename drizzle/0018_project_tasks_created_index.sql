DROP INDEX "project_tasks_project_idx";--> statement-breakpoint
CREATE INDEX "project_tasks_project_created_idx" ON "project_tasks" USING btree ("project_id","created_at","id");