import { Hono } from 'hono';
import { z } from 'zod';
import { uuidParamSchema } from '../../../core/dto/common.dto';
import { requirePermission, validate } from '../../../core/middlewares';
import { describeEndpoint } from '../../../core/openapi';
import { projectCommentsController } from './project-comments.controller';
import { PROJECT_COMMENT_MESSAGES } from './project-comments.messages';
import { PROJECT_COMMENT_PERMISSIONS } from './project-comments.permissions';
import {
  createProjectCommentSchema,
  projectCommentListQuerySchema,
  projectCommentParentParamSchema,
  projectCommentResponseSchema,
  updateProjectCommentSchema,
} from './project-comments.dto';

const tags = ['ProjectComments'];

/** Mounted on `/projects/:projectId/comments`: the project's projectComments. */
const parentRouter = new Hono();

parentRouter.post(
  '/',
  describeEndpoint({
    tags,
    summary: 'Add a projectComment to a project',
    response: {
      status: 201,
      description: 'Created',
      message: PROJECT_COMMENT_MESSAGES.CREATED,
      data: projectCommentResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_COMMENT_PERMISSIONS.create),
  validate({ params: projectCommentParentParamSchema, body: createProjectCommentSchema }),
  projectCommentsController.create,
);
parentRouter.get(
  '/',
  describeEndpoint({
    tags,
    summary: "List a project's projectComments (cursor, newest first)",
    description:
      'For scrolling: send `meta.next_cursor` as `cursor` until it is `null`. A comment added in between repeats or hides nothing. No total.',
    response: {
      status: 200,
      description: 'A page',
      message: PROJECT_COMMENT_MESSAGES.LIST_RETRIEVED,
      cursorItem: projectCommentResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_COMMENT_PERMISSIONS.read),
  validate({ params: projectCommentParentParamSchema, query: projectCommentListQuerySchema }),
  projectCommentsController.list,
);

/** Mounted on `/project-comments`: one projectComment by its own id. */
const router = new Hono();

router.get(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Get a projectComment by id',
    response: {
      status: 200,
      description: 'Found',
      message: PROJECT_COMMENT_MESSAGES.RETRIEVED,
      data: projectCommentResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_COMMENT_PERMISSIONS.read),
  validate({ params: uuidParamSchema }),
  projectCommentsController.getById,
);
router.patch(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Update a projectComment (only the given fields)',
    response: {
      status: 200,
      description: 'Updated',
      message: PROJECT_COMMENT_MESSAGES.UPDATED,
      data: projectCommentResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_COMMENT_PERMISSIONS.update),
  validate({ params: uuidParamSchema, body: updateProjectCommentSchema }),
  projectCommentsController.update,
);
router.delete(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Delete a projectComment (soft delete; restorable)',
    response: {
      status: 200,
      description: 'Deleted',
      message: PROJECT_COMMENT_MESSAGES.DELETED,
      data: z.null(),
    },
    errors: [404],
  }),
  requirePermission(PROJECT_COMMENT_PERMISSIONS.delete),
  validate({ params: uuidParamSchema }),
  projectCommentsController.remove,
);
router.post(
  '/:id/restore',
  describeEndpoint({
    tags,
    summary: 'Restore a soft-deleted projectComment',
    response: {
      status: 200,
      description: 'Restored',
      message: PROJECT_COMMENT_MESSAGES.RESTORED,
      data: projectCommentResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_COMMENT_PERMISSIONS.restore),
  validate({ params: uuidParamSchema }),
  projectCommentsController.restore,
);

export { parentRouter as projectCommentsParentRouter, router as projectCommentsRouter };
