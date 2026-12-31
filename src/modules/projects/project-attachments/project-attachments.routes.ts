import { Hono } from 'hono';
import { z } from 'zod';
import { FILE_ERRORS, FILE_TYPES } from '../../../core/files';
import { uuidParamSchema } from '../../../core/dto/common.dto';
import { requirePermission, validate } from '../../../core/middlewares';
import { describeEndpoint } from '../../../core/openapi';
import { projectAttachmentsController } from './project-attachments.controller';
import { PROJECT_ATTACHMENT_MESSAGES } from './project-attachments.messages';
import {
  createProjectAttachmentSchema,
  projectAttachmentContentQuerySchema,
  projectAttachmentLinkResponseSchema,
  projectAttachmentListQuerySchema,
  projectAttachmentParentParamSchema,
  projectAttachmentResponseSchema,
} from './project-attachments.dto';
import { PROJECT_ATTACHMENT_PERMISSIONS } from './project-attachments.permissions';

const tags = ['ProjectAttachments'];

/** Mounted on `/projects/:projectId/attachments`: the project's projectAttachments. */
const parentRouter = new Hono();

parentRouter.post(
  '/',
  describeEndpoint({
    tags,
    summary: 'Attach an uploaded file to a project',
    description: 'The file must be an upload of the caller that no other record uses.',
    response: {
      status: 201,
      description: 'Created',
      message: PROJECT_ATTACHMENT_MESSAGES.CREATED,
      data: projectAttachmentResponseSchema,
    },
    errors: [404, { status: 409, codes: [FILE_ERRORS.FILE_ALREADY_ATTACHED] }],
  }),
  requirePermission(PROJECT_ATTACHMENT_PERMISSIONS.create),
  validate({ params: projectAttachmentParentParamSchema, body: createProjectAttachmentSchema }),
  projectAttachmentsController.create,
);
parentRouter.get(
  '/',
  describeEndpoint({
    tags,
    summary: "List a project's projectAttachments (paginated, newest first)",
    response: {
      status: 200,
      description: 'A page',
      message: PROJECT_ATTACHMENT_MESSAGES.LIST_RETRIEVED,
      paginatedItem: projectAttachmentResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_ATTACHMENT_PERMISSIONS.read),
  validate({ params: projectAttachmentParentParamSchema, query: projectAttachmentListQuerySchema }),
  projectAttachmentsController.list,
);

/** Mounted on `/project-attachments`: one projectAttachment by its own id. */
const router = new Hono();

router.get(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Get a projectAttachment by id',
    response: {
      status: 200,
      description: 'Found',
      message: PROJECT_ATTACHMENT_MESSAGES.RETRIEVED,
      data: projectAttachmentResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_ATTACHMENT_PERMISSIONS.read),
  validate({ params: uuidParamSchema }),
  projectAttachmentsController.getById,
);
router.get(
  '/:id/content',
  describeEndpoint({
    tags,
    summary: 'Download the file of a projectAttachment',
    description:
      'The file itself, not JSON. `disposition=inline` shows an image or a PDF; every other file is always saved. For `<img src>` or a plain link, which send no access token, ask for a link instead.',
    response: {
      status: 200,
      description: 'The file',
      file: {
        contentTypes: [
          FILE_TYPES.jpeg,
          FILE_TYPES.png,
          FILE_TYPES.webp,
          FILE_TYPES.pdf,
          FILE_TYPES.xlsx,
        ],
      },
    },
    errors: [404, { status: 503, codes: [FILE_ERRORS.FILE_STORAGE_UNAVAILABLE] }],
  }),
  requirePermission(PROJECT_ATTACHMENT_PERMISSIONS.read),
  validate({ params: uuidParamSchema, query: projectAttachmentContentQuerySchema }),
  projectAttachmentsController.content,
);
router.post(
  '/:id/link',
  describeEndpoint({
    tags,
    summary: 'Make a link to the file of a projectAttachment',
    description:
      'The link opens the file without an access token until `expires_at` (`FILES_LINK_TTL_SECONDS`, 5 minutes by default), for whoever has it. `url` is complete or a path of this API: resolve it against the address of the API, `new URL(url, apiUrl)`.',
    response: {
      status: 200,
      description: 'Created',
      message: PROJECT_ATTACHMENT_MESSAGES.LINK_CREATED,
      data: projectAttachmentLinkResponseSchema,
    },
    errors: [404, { status: 503, codes: [FILE_ERRORS.FILE_STORAGE_UNAVAILABLE] }],
  }),
  requirePermission(PROJECT_ATTACHMENT_PERMISSIONS.read),
  validate({ params: uuidParamSchema, query: projectAttachmentContentQuerySchema }),
  projectAttachmentsController.link,
);
router.delete(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Delete a projectAttachment (soft delete; restorable)',
    response: {
      status: 200,
      description: 'Deleted',
      message: PROJECT_ATTACHMENT_MESSAGES.DELETED,
      data: z.null(),
    },
    errors: [404],
  }),
  requirePermission(PROJECT_ATTACHMENT_PERMISSIONS.delete),
  validate({ params: uuidParamSchema }),
  projectAttachmentsController.remove,
);
router.post(
  '/:id/restore',
  describeEndpoint({
    tags,
    summary: 'Restore a soft-deleted projectAttachment',
    response: {
      status: 200,
      description: 'Restored',
      message: PROJECT_ATTACHMENT_MESSAGES.RESTORED,
      data: projectAttachmentResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_ATTACHMENT_PERMISSIONS.restore),
  validate({ params: uuidParamSchema }),
  projectAttachmentsController.restore,
);

export { parentRouter as projectAttachmentsParentRouter, router as projectAttachmentsRouter };
