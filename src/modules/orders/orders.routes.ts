import { Hono } from 'hono';
import { z } from 'zod';
import { uuidChildParamSchema, uuidParamSchema } from '../../core/dto/common.dto';
import { requirePermission, validate } from '../../core/middlewares';
import { describeEndpoint } from '../../core/openapi';
import { ordersController } from './orders.controller';
import { ORDER_MESSAGES } from './orders.messages';
import {
  createOrderItemSchema,
  createOrderSchema,
  orderItemResponseSchema,
  orderListQuerySchema,
  orderResponseSchema,
  syncOrderItemsSchema,
  updateOrderItemSchema,
  updateOrderSchema,
} from './orders.dto';
import { ORDER_PERMISSIONS } from './orders.permissions';
// files:start
import { FILE_ERRORS, PDF_CONTENT_TYPE } from '../../core/files';
import { orderPdfQuerySchema } from './orders.dto';
// files:end

const router = new Hono();
const tags = ['Orders'];

router.post(
  '/',
  describeEndpoint({
    tags,
    summary: 'Create a order',
    response: {
      status: 201,
      description: 'Created',
      message: ORDER_MESSAGES.CREATED,
      data: orderResponseSchema,
    },
  }),
  requirePermission(ORDER_PERMISSIONS.create),
  validate({ body: createOrderSchema }),
  ordersController.create,
);
router.get(
  '/',
  describeEndpoint({
    tags,
    summary: 'List orders (paginated, sortable, searchable)',
    response: {
      status: 200,
      description: 'A page',
      message: ORDER_MESSAGES.LIST_RETRIEVED,
      paginatedItem: orderResponseSchema,
    },
  }),
  requirePermission(ORDER_PERMISSIONS.read),
  validate({ query: orderListQuerySchema }),
  ordersController.list,
);
router.get(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Get a order by id',
    response: {
      status: 200,
      description: 'Found',
      message: ORDER_MESSAGES.RETRIEVED,
      data: orderResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(ORDER_PERMISSIONS.read),
  validate({ params: uuidParamSchema }),
  ordersController.getById,
);
router.patch(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Update a order (only the given fields)',
    response: {
      status: 200,
      description: 'Updated',
      message: ORDER_MESSAGES.UPDATED,
      data: orderResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(ORDER_PERMISSIONS.update),
  validate({ params: uuidParamSchema, body: updateOrderSchema }),
  ordersController.update,
);
router.delete(
  '/:id',
  describeEndpoint({
    tags,
    summary: 'Delete a order (soft delete; restorable)',
    response: {
      status: 200,
      description: 'Deleted',
      message: ORDER_MESSAGES.DELETED,
      data: z.null(),
    },
    errors: [404],
  }),
  requirePermission(ORDER_PERMISSIONS.delete),
  validate({ params: uuidParamSchema }),
  ordersController.remove,
);
// files:start
router.get(
  '/:id/pdf',
  describeEndpoint({
    tags,
    summary: 'Download a order with its items as a PDF',
    description:
      'A file, not JSON: the items in a table that repeats its header on every page, each page numbered. Made by a heavy job (`FILES_JOB_*`) before the answer starts, so a full line is a 503 with `Retry-After`.',
    response: {
      status: 200,
      description: 'The PDF',
      file: { contentTypes: [PDF_CONTENT_TYPE] },
    },
    errors: [
      404,
      { status: 400, codes: [FILE_ERRORS.FILE_PDF_TOO_LARGE, FILE_ERRORS.FILE_CLIENT_GONE] },
      { status: 503, codes: [FILE_ERRORS.FILE_JOBS_BUSY] },
    ],
  }),
  requirePermission(ORDER_PERMISSIONS.read),
  validate({ params: uuidParamSchema, query: orderPdfQuerySchema }),
  ordersController.pdf,
);
// files:end
router.post(
  '/:id/restore',
  describeEndpoint({
    tags,
    summary: 'Restore a soft-deleted order',
    response: {
      status: 200,
      description: 'Restored',
      message: ORDER_MESSAGES.RESTORED,
      data: orderResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(ORDER_PERMISSIONS.restore),
  validate({ params: uuidParamSchema }),
  ordersController.restore,
);

router.get(
  '/:id/items',
  describeEndpoint({
    tags,
    summary: "List a order's items",
    response: {
      status: 200,
      description: 'Items, oldest first',
      message: ORDER_MESSAGES.ITEMS_RETRIEVED,
      data: z.array(orderItemResponseSchema),
    },
    errors: [404],
  }),
  requirePermission(ORDER_PERMISSIONS.read),
  validate({ params: uuidParamSchema }),
  ordersController.listItems,
);
router.post(
  '/:id/items',
  describeEndpoint({
    tags,
    summary: 'Add an item to a order',
    response: {
      status: 201,
      description: 'Item added',
      message: ORDER_MESSAGES.ITEM_CREATED,
      data: orderItemResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(ORDER_PERMISSIONS.update),
  validate({ params: uuidParamSchema, body: createOrderItemSchema }),
  ordersController.addItem,
);
router.put(
  '/:id/items',
  describeEndpoint({
    tags,
    summary: "Replace a order's item list (update kept ids, add new, delete missing)",
    response: {
      status: 200,
      description: 'The saved list',
      message: ORDER_MESSAGES.ITEMS_SAVED,
      data: z.array(orderItemResponseSchema),
    },
    errors: [404],
  }),
  requirePermission(ORDER_PERMISSIONS.update),
  validate({ params: uuidParamSchema, body: syncOrderItemsSchema }),
  ordersController.syncItems,
);
router.patch(
  '/:id/items/:childId',
  describeEndpoint({
    tags,
    summary: 'Update an item (only the given fields)',
    response: {
      status: 200,
      description: 'Item updated',
      message: ORDER_MESSAGES.ITEM_UPDATED,
      data: orderItemResponseSchema,
    },
    errors: [404],
  }),
  requirePermission(ORDER_PERMISSIONS.update),
  validate({ params: uuidChildParamSchema, body: updateOrderItemSchema }),
  ordersController.updateItem,
);
router.delete(
  '/:id/items/:childId',
  describeEndpoint({
    tags,
    summary: 'Delete an item',
    response: {
      status: 200,
      description: 'Item deleted',
      message: ORDER_MESSAGES.ITEM_DELETED,
      data: z.null(),
    },
    errors: [404],
  }),
  requirePermission(ORDER_PERMISSIONS.update),
  validate({ params: uuidChildParamSchema }),
  ordersController.deleteItem,
);

export { router as ordersRouter };
