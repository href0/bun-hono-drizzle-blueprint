import { z } from 'zod';
import {
  instantRangeQuery,
  listQuerySchema,
  searchQueryField,
  strictListQuery,
} from '../../../core/dto/list-query.dto';
import { isoInstant } from '../../../core/openapi';
// files:start
import { timeZoneField } from '../../../core/dto/datetime.dto';
import { SPREADSHEET_FORMATS } from '../../../core/files';
// files:end

/** The parent in the path: `/projects/:projectId/tasks`. */
export const projectTaskParentParamSchema = z.object({
  projectId: z.guid(),
});

export type ProjectTaskParentParamDto = z.infer<typeof projectTaskParentParamSchema>;

export const createProjectTaskSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
});

export type CreateProjectTaskDto = z.infer<typeof createProjectTaskSchema>;

/** Partial update: only the given fields change. */
export const updateProjectTaskSchema = createProjectTaskSchema
  .partial()
  .refine((dto) => Object.keys(dto).length > 0, { error: 'At least one field must be provided' });

export type UpdateProjectTaskDto = z.infer<typeof updateProjectTaskSchema>;

/** Fields the parent's list may sort by (D41); the repository maps each one to its column. */
export const PROJECT_TASK_SORTABLE = ['createdAt', 'updatedAt', 'name'] as const;

export type ProjectTaskSortField = (typeof PROJECT_TASK_SORTABLE)[number];

/** `?sort=&q=&created_from=&created_to=` on the parent's collection; `q` searches the name. */
export const projectTaskListQuerySchema = strictListQuery(
  listQuerySchema(PROJECT_TASK_SORTABLE).extend({
    q: searchQueryField,
    ...instantRangeQuery('created'),
  }),
  { ranges: ['created'] },
);

export type ProjectTaskListQueryDto = z.infer<typeof projectTaskListQuerySchema>;

// files:start
/** The filters of the list, without its page and sort: `?format=&timezone=&q=&created_from=&created_to=`. */
export const projectTaskExportQuerySchema = strictListQuery(
  z.object({
    format: z.enum(SPREADSHEET_FORMATS).default('xlsx'),
    timezone: timeZoneField.default('UTC').meta({
      description: 'The zone the times are written in; a spreadsheet has none of its own',
    }),
    q: searchQueryField,
    ...instantRangeQuery('created'),
  }),
  { ranges: ['created'] },
);

export type ProjectTaskExportQueryDto = z.infer<typeof projectTaskExportQuerySchema>;

/** What an import stored: every row of the workbook, or nothing. */
export const projectTaskImportResponseSchema = z.object({
  count: z.number().int().positive().meta({ description: 'Tasks stored, one per data row' }),
});
// files:end

export const projectTaskResponseSchema = z.object({
  id: z.guid(),
  projectId: z.guid(),
  name: z.string(),
  createdAt: isoInstant(),
  updatedAt: isoInstant(),
});

export type ProjectTaskResponse = z.infer<typeof projectTaskResponseSchema>;
