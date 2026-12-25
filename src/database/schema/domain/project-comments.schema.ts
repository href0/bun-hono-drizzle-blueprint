import { index, varchar } from 'drizzle-orm/pg-core';
import { auditColumns, parentReference, softDelete, timestamps, uuidPrimaryKey } from '../columns';
import { appTable } from '../schemas';
import { projects } from './projects.schema';

/**
 * Dependent like `project_tasks`, read as a cursor list (D120, D121): the index holds the order of
 * that list, so every page starts where the previous one ended. It serves the foreign key too.
 */
export const projectComments = appTable(
  'project_comments',
  {
    id: uuidPrimaryKey(),
    projectId: parentReference('project_id', () => projects.id),
    body: varchar('body', { length: 2000 }).notNull(),
    ...timestamps(),
    ...auditColumns(),
    ...softDelete(),
  },
  (table) => [
    index('project_comments_project_created_idx').on(table.projectId, table.createdAt, table.id),
  ],
);

export type ProjectComment = typeof projectComments.$inferSelect;
