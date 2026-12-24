import { boolean, index, varchar } from 'drizzle-orm/pg-core';
import { auditColumns, parentReference, softDelete, timestamps, uuidPrimaryKey } from '../columns';
import { appTable } from '../schemas';
import { users } from './users.schema';

export const projects = appTable(
  'projects',
  {
    id: uuidPrimaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    ...timestamps(),
    ...auditColumns(),
    ...softDelete(),
    /** Who the project belongs to (D108): filled by the repository, never by the client. */
    ownerId: parentReference('owner_id', () => users.id),
  },
  (table) => [index('projects_owner_idx').on(table.ownerId)],
);

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
