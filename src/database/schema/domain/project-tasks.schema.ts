import { index, varchar } from 'drizzle-orm/pg-core';
import { auditColumns, parentReference, softDelete, timestamps, uuidPrimaryKey } from '../columns';
import { appTable } from '../schemas';
import { projects } from './projects.schema';

/** Dependent: own page and soft delete, always under one project (DependentRepository). */
export const projectTasks = appTable(
  'project_tasks',
  {
    id: uuidPrimaryKey(),
    projectId: parentReference('project_id', () => projects.id),
    name: varchar('name', { length: 255 }).notNull(),
    ...timestamps(),
    ...auditColumns(),
    ...softDelete(),
  },
  // Ends with `created_at, id`: the project's tasks newest first, also as a cursor list (D120, R85).
  (table) => [
    index('project_tasks_project_created_idx').on(table.projectId, table.createdAt, table.id),
  ],
);

export type ProjectTask = typeof projectTasks.$inferSelect;
