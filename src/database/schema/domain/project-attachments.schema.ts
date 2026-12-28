import { index } from 'drizzle-orm/pg-core';
import {
  activeUniqueIndex,
  auditColumns,
  parentReference,
  softDelete,
  timestamps,
  uuidPrimaryKey,
} from '../columns';
import { appTable } from '../schemas';
import { files } from './files.schema';
import { projects } from './projects.schema';

/** Dependent like `project_tasks`: a file that belongs to a project (D138). One file, one place. */
export const projectAttachments = appTable(
  'project_attachments',
  {
    id: uuidPrimaryKey(),
    projectId: parentReference('project_id', () => projects.id),
    fileId: parentReference('file_id', () => files.id),
    ...timestamps(),
    ...auditColumns(),
    ...softDelete(),
  },
  (table) => [
    index('project_attachments_project_idx').on(table.projectId),
    index('project_attachments_file_idx').on(table.fileId),
    activeUniqueIndex('project_attachments_file_active_uq', [table.fileId], table.deletedAt),
  ],
);

export type ProjectAttachment = typeof projectAttachments.$inferSelect;
