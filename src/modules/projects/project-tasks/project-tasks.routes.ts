import { Hono } from 'hono';
import { z } from 'zod';
import { uuidParamSchema } from '../../../core/dto/common.dto';
import { requirePermission, validate } from '../../../core/middlewares';
import { describeEndpoint } from '../../../core/openapi';
import { projectTasksController } from './project-tasks.controller';
import { PROJECT_TASK_MESSAGES } from './project-tasks.messages';
import {
  createProjectTaskSchema,
  projectTaskListQuerySchema,
  projectTaskParentParamSchema,
  projectTaskResponseSchema,
  updateProjectTaskSchema,
} from './project-tasks.dto';
import { PROJECT_TASK_PERMISSIONS } from './project-tasks.permissions';
// files:start
import { FILE_ERRORS, SPREADSHEET_CONTENT_TYPES } from '../../../core/files';
import { projectTaskExportQuerySchema, projectTaskImportResponseSchema } from './project-tasks.dto';
// files:end

const tags = ['ProjectTasks'];

/** Mounted on `/projects/:projectId/tasks`: the project's projectTasks. */
const parentRouter = new Hono();

parentRouter.post(
  '/',
  describeEndpoint({
    tags,
    summary: 'Add a projectTask to a project',
    response: {
      status: 201,
      description: 'Created',
      message: PROJECT_TASK_MESSAGES.CREATED,
      data: projectTaskResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_TASK_PERMISSIONS.create),
  validate({ params: projectTaskParentParamSchema, body: createProjectTaskSchema }),
  projectTasksController.create,
);
parentRouter.get(
  '/',
  describeEndpoint({
    tags,
    summary: "List a project's projectTasks (paginated, sortable, searchable)",
    response: {
      status: 200,
      description: 'A page',
      message: PROJECT_TASK_MESSAGES.LIST_RETRIEVED,
      paginatedItem: projectTaskResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_TASK_PERMISSIONS.read),
  validate({ params: projectTaskParentParamSchema, query: projectTaskListQuerySchema }),
  projectTasksController.list,
);
// files:start
parentRouter.get(
  '/export',
  describeEndpoint({
    tags,
    summary: "Export a project's projectTasks as Excel or CSV",
    description:
      'The filters of the list, all rows newest first, as a file (not JSON). More rows than `FILES_EXPORT_MAX_ROWS` is a 400 before anything is sent. A download that breaks off was cut by the server: it is not a whole file.',
    response: {
      status: 200,
      description: 'The file',
      file: { contentTypes: [SPREADSHEET_CONTENT_TYPES.xlsx, SPREADSHEET_CONTENT_TYPES.csv] },
    },
    errors: [404, { status: 400, codes: [FILE_ERRORS.FILE_EXPORT_TOO_MANY_ROWS] }],
  }),
  requirePermission(PROJECT_TASK_PERMISSIONS.read),
  validate({ params: projectTaskParentParamSchema, query: projectTaskExportQuerySchema }),
  projectTasksController.export,
);
parentRouter.post(
  '/import',
  describeEndpoint({
    tags,
    summary: 'Import projectTasks into a project from an Excel workbook',
    description:
      'The body is the workbook itself, not a form: the template of `GET …/import/template`, filled in. Every row is checked like a POST; one wrong row names its cell in `details` and nothing is stored. At most `FILES_IMPORT_MAX_ROWS` rows.',
    fileBody: {
      contentTypes: [SPREADSHEET_CONTENT_TYPES.xlsx],
      description:
        'An XLSX of at most `FILES_MAX_BYTES` (default 10 MB), read by its content: the first sheet, the header of the template in its first row.',
    },
    response: {
      status: 201,
      description: 'Every row stored',
      message: PROJECT_TASK_MESSAGES.IMPORTED,
      data: projectTaskImportResponseSchema,
    },
    errors: [
      404,
      {
        status: 400,
        codes: [
          FILE_ERRORS.FILE_IMPORT_NOT_WORKBOOK,
          FILE_ERRORS.FILE_IMPORT_UNREADABLE,
          FILE_ERRORS.FILE_IMPORT_HEADERS_MISMATCH,
          FILE_ERRORS.FILE_IMPORT_NO_ROWS,
          FILE_ERRORS.FILE_IMPORT_TOO_MANY_ROWS,
          FILE_ERRORS.FILE_IMPORT_INVALID_ROWS,
          FILE_ERRORS.FILE_UPLOAD_INCOMPLETE,
          FILE_ERRORS.FILE_CLIENT_GONE,
        ],
      },
      { status: 503, codes: [FILE_ERRORS.FILE_JOBS_BUSY] },
    ],
  }),
  requirePermission(PROJECT_TASK_PERMISSIONS.create),
  validate({ params: projectTaskParentParamSchema }),
  projectTasksController.import,
);
parentRouter.get(
  '/import/template',
  describeEndpoint({
    tags,
    summary: 'Download the Excel template of the import',
    description:
      'An XLSX with the header the import expects, in its first row. Fill in one projectTask per row under it, then send it to `POST …/import`.',
    response: {
      status: 200,
      description: 'The template',
      file: { contentTypes: [SPREADSHEET_CONTENT_TYPES.xlsx] },
    },
    errors: [404],
  }),
  requirePermission(PROJECT_TASK_PERMISSIONS.create),
  validate({ params: projectTaskParentParamSchema }),
  projectTasksController.importTemplate,
);
// files:end

/** Mounted on `/project-tasks`: one projectTask by its own id. */
const router = new Hono();

router.get(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Get a projectTask by id',
    response: {
      status: 200,
      description: 'Found',
      message: PROJECT_TASK_MESSAGES.RETRIEVED,
      data: projectTaskResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_TASK_PERMISSIONS.read),
  validate({ params: uuidParamSchema }),
  projectTasksController.getById,
);
router.patch(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Update a projectTask (only the given fields)',
    response: {
      status: 200,
      description: 'Updated',
      message: PROJECT_TASK_MESSAGES.UPDATED,
      data: projectTaskResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_TASK_PERMISSIONS.update),
  validate({ params: uuidParamSchema, body: updateProjectTaskSchema }),
  projectTasksController.update,
);
router.delete(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Delete a projectTask (soft delete; restorable)',
    response: {
      status: 200,
      description: 'Deleted',
      message: PROJECT_TASK_MESSAGES.DELETED,
      data: z.null(),
    },
    errors: [404],
  }),
  requirePermission(PROJECT_TASK_PERMISSIONS.delete),
  validate({ params: uuidParamSchema }),
  projectTasksController.remove,
);
router.post(
  '/:id/restore',
  describeEndpoint({
    tags,
    summary: 'Restore a soft-deleted projectTask',
    response: {
      status: 200,
      description: 'Restored',
      message: PROJECT_TASK_MESSAGES.RESTORED,
      data: projectTaskResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(PROJECT_TASK_PERMISSIONS.restore),
  validate({ params: uuidParamSchema }),
  projectTasksController.restore,
);

export { parentRouter as projectTasksParentRouter, router as projectTasksRouter };
