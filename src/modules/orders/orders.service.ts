import {
  ordersRepository,
  orderItemsRepository,
  OrdersRepository,
  OrderItemsRepository,
} from './orders.repository';
import { NotFoundError } from '../../core/errors';
import type {
  CreateOrderDto,
  CreateOrderItemDto,
  OrderListQueryDto,
  SyncOrderItemsDto,
  UpdateOrderDto,
  UpdateOrderItemDto,
} from './orders.dto';
import { orderItemNotFoundMessage, orderNotFoundMessage } from './orders.messages';
import type { Order, OrderItem } from '../../database/schema';
// files:start
import { pdfDownload, type PdfDefinition } from '../../core/files';
import type { Download } from '../../core/response';
import type { OrderPdfQueryDto } from './orders.dto';

/**
 * The PDF of one order with its items: a table that repeats its header on every page it runs
 * over, and the number of each page at its foot. Text of the order goes in as text, never as the
 * source of an image: the job refuses a path or an address there.
 */
const orderPdfDefinition = (
  order: Order,
  items: readonly OrderItem[],
  timeZone: string,
): PdfDefinition => {
  const createdAt = order.createdAt
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString({ smallestUnit: 'minute' })
    .replace('T', ' ');
  const total = items.reduce((sum, item) => sum + item.quantity, 0);
  return {
    info: { title: `Order ${order.code}` },
    content: [
      { text: `Order ${order.code}`, style: 'title' },
      { text: `Created ${createdAt} (${timeZone})`, style: 'meta' },
      ...(order.note === null ? [] : [{ text: order.note, style: 'note' }]),
      {
        table: {
          headerRows: 1,
          widths: ['auto', '*', 'auto'],
          body: [
            [
              { text: 'No.', style: 'head' },
              { text: 'Description', style: 'head' },
              { text: 'Quantity', style: 'head', alignment: 'right' },
            ],
            ...items.map((item, index) => [
              String(index + 1),
              item.description,
              { text: String(item.quantity), alignment: 'right' as const },
            ]),
            [
              '',
              { text: 'Total', bold: true },
              { text: String(total), bold: true, alignment: 'right' },
            ],
          ],
        },
        layout: 'lightHorizontalLines',
      },
    ],
    styles: {
      title: { fontSize: 18, bold: true, margin: [0, 0, 0, 4] },
      meta: { fontSize: 9, color: '#555555', margin: [0, 0, 0, 12] },
      note: { margin: [0, 0, 0, 12] },
      head: { bold: true },
    },
    defaultStyle: { fontSize: 10 },
    footer: { text: 'Page {page} of {pages}', alignment: 'center', fontSize: 8 },
  };
};
// files:end

export class OrdersService {
  constructor(
    private readonly headers: OrdersRepository = ordersRepository,
    private readonly items: OrderItemsRepository = orderItemsRepository,
  ) {}

  async createOrder(dto: CreateOrderDto): Promise<Order> {
    return this.headers.create({ ...dto });
  }

  async getOrderById(id: string): Promise<Order> {
    const record = await this.headers.findById(id);
    if (!record) throw new NotFoundError(orderNotFoundMessage(id));
    return record;
  }

  async listOrders(query: OrderListQueryDto): Promise<{ records: Order[]; total: number }> {
    const { rows, total } = await this.headers.findOrderList(query);
    return { records: rows, total };
  }

  async updateOrder(id: string, dto: UpdateOrderDto): Promise<Order> {
    const updated = await this.headers.updateById(id, dto);
    if (!updated) throw new NotFoundError(orderNotFoundMessage(id));
    return updated;
  }

  /** Soft delete; the items stay (restorable with the header). */
  async deleteOrder(id: string): Promise<void> {
    const deleted = await this.headers.softDeleteById(id);
    if (!deleted) throw new NotFoundError(orderNotFoundMessage(id));
  }

  async restoreOrder(id: string): Promise<Order> {
    const restored = await this.headers.restoreById(id);
    if (!restored) throw new NotFoundError(orderNotFoundMessage(id));
    return restored;
  }

  async listItems(headerId: string): Promise<OrderItem[]> {
    return this.items.findAllForParent(headerId);
  }

  async addItem(headerId: string, dto: CreateOrderItemDto): Promise<OrderItem> {
    return this.items.createForParent(headerId, dto);
  }

  async updateItem(headerId: string, itemId: string, dto: UpdateOrderItemDto): Promise<OrderItem> {
    const updated = await this.items.updateForParent(headerId, itemId, dto);
    if (!updated) throw new NotFoundError(orderItemNotFoundMessage(itemId));
    return updated;
  }

  async deleteItem(headerId: string, itemId: string): Promise<void> {
    const deleted = await this.items.deleteForParent(headerId, itemId);
    if (!deleted) throw new NotFoundError(orderItemNotFoundMessage(itemId));
  }

  async syncItems(headerId: string, dto: SyncOrderItemsDto): Promise<OrderItem[]> {
    return this.items.syncForParent(headerId, dto.items);
  }

  // files:start
  /** The order and its items as a PDF, made by a job (D136, D137): a 404 before any job starts. */
  async orderPdf(id: string, query: OrderPdfQueryDto, request: Request): Promise<Download> {
    const order = await this.getOrderById(id);
    const items = await this.items.findAllForParent(id);
    return pdfDownload(orderPdfDefinition(order, items, query.timezone), {
      name: `order-${order.code}`,
      request,
    });
  }
  // files:end
}

export const ordersService = new OrdersService();
