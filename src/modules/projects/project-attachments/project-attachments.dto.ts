import { z } from 'zod';
import {
  instantRangeQuery,
  listQuerySchema,
  strictListQuery,
} from '../../../core/dto/list-query.dto';
import { isoInstant } from '../../../core/openapi';

/** The parent in the path: `/projects/:projectId/attachments`. */
export const projectAttachmentParentParamSchema = z.object({
  projectId: z.guid(),
});

export type ProjectAttachmentParentParamDto = z.infer<typeof projectAttachmentParentParamSchema>;

/** An upload of the caller: the `id` that `POST /files` answered. */
export const createProjectAttachmentSchema = z.object({
  fileId: z.guid(),
});

export type CreateProjectAttachmentDto = z.infer<typeof createProjectAttachmentSchema>;

/** Fields the parent's list may sort by (D41); the repository maps each one to its column. */
export const PROJECT_ATTACHMENT_SORTABLE = ['createdAt'] as const;

export type ProjectAttachmentSortField = (typeof PROJECT_ATTACHMENT_SORTABLE)[number];

/** `?sort=&created_from=&created_to=` on the parent's collection. */
export const projectAttachmentListQuerySchema = strictListQuery(
  listQuerySchema(PROJECT_ATTACHMENT_SORTABLE).extend(instantRangeQuery('created')),
  { ranges: ['created'] },
);

export type ProjectAttachmentListQueryDto = z.infer<typeof projectAttachmentListQuerySchema>;

/** `inline` to show an image or a PDF; any other file is saved, whatever is asked for. */
export const projectAttachmentContentQuerySchema = z.object({
  disposition: z.enum(['attachment', 'inline']).default('attachment'),
});

export type ProjectAttachmentContentQueryDto = z.infer<typeof projectAttachmentContentQuerySchema>;

export const projectAttachmentLinkResponseSchema = z.object({
  /** Complete, or a path of this API: resolve it against the address of the API. */
  url: z.string(),
  expiresAt: isoInstant(),
});

export const projectAttachmentResponseSchema = z.object({
  id: z.guid(),
  projectId: z.guid(),
  fileId: z.guid(),
  originalName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  createdAt: isoInstant(),
});

export type ProjectAttachmentResponse = z.infer<typeof projectAttachmentResponseSchema>;
