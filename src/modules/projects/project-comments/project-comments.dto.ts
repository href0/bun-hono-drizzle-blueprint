import { z } from 'zod';
import { cursorQuerySchema } from '../../../core/dto/cursor-query.dto';
import { instantRangeQuery, strictListQuery } from '../../../core/dto/list-query.dto';
import { isoInstant } from '../../../core/openapi';

/** The parent in the path: `/projects/:projectId/comments`. */
export const projectCommentParentParamSchema = z.object({
  projectId: z.guid(),
});

export type ProjectCommentParentParamDto = z.infer<typeof projectCommentParentParamSchema>;

export const createProjectCommentSchema = z.object({
  body: z.string().min(1, 'Body is required').max(2000),
});

export type CreateProjectCommentDto = z.infer<typeof createProjectCommentSchema>;

/** Partial update: only the given fields change. */
export const updateProjectCommentSchema = createProjectCommentSchema
  .partial()
  .refine((dto) => Object.keys(dto).length > 0, { error: 'At least one field must be provided' });

export type UpdateProjectCommentDto = z.infer<typeof updateProjectCommentSchema>;

/** Fields the parent's list may sort by: only what the table has an index for (D120). */
export const PROJECT_COMMENT_SORTABLE = ['createdAt'] as const;

export type ProjectCommentSortField = (typeof PROJECT_COMMENT_SORTABLE)[number];

/**
 * `?cursor=&per_page=&sort=&created_from=&created_to=` on the parent's collection. Comments keep
 * coming while somebody scrolls through them, so the list takes a cursor instead of `page`.
 */
export const projectCommentListQuerySchema = strictListQuery(
  cursorQuerySchema(PROJECT_COMMENT_SORTABLE).extend(instantRangeQuery('created')),
  { ranges: ['created'] },
);

export type ProjectCommentListQueryDto = z.infer<typeof projectCommentListQuerySchema>;

export const projectCommentResponseSchema = z.object({
  id: z.guid(),
  projectId: z.guid(),
  body: z.string(),
  createdAt: isoInstant(),
  updatedAt: isoInstant(),
});

export type ProjectCommentResponse = z.infer<typeof projectCommentResponseSchema>;
