import { describe, expect, it } from 'bun:test';
import { Temporal } from 'temporal-polyfill';
import { NotFoundError } from '../../core/errors';
import { OrdersService } from './orders.service';
import type { OrdersRepository, OrderItemsRepository } from './orders.repository';
import type { Order, OrderItem } from '../../database/schema';
// files:start
import { pdfText } from '../../../test/helpers/pdf-text';
// files:end

const AT = Temporal.Instant.from('2026-10-05T03:00:00Z');
const ORDER: Order = {
  id: '0192f1d0-0000-7000-8000-000000000001',
  code: 'ORD-1',
  note: null,
  createdAt: AT,
  updatedAt: AT,
  createdBy: 'system',
  updatedBy: 'system',
  deletedAt: null,
};
const ITEM: OrderItem = {
  id: '0192f1d0-0000-7000-8000-00000000000a',
  orderId: ORDER.id,
  description: 'Widget',
  quantity: 2,
  createdAt: AT,
  updatedAt: AT,
  createdBy: 'system',
  updatedBy: 'system',
};

const serviceWith = (
  headers: Partial<OrdersRepository> = {},
  items: Partial<OrderItemsRepository> = {},
): OrdersService => new OrdersService(headers as OrdersRepository, items as OrderItemsRepository);

describe('OrdersService (Unit)', () => {
  it('creates, gets and lists headers', async () => {
    let listQuery: unknown;
    const service = serviceWith({
      create: async () => ORDER,
      findById: async () => ORDER,
      findOrderList: async (query) => {
        listQuery = query;
        return { rows: [ORDER], total: 1 };
      },
    });

    expect(await service.createOrder({ code: 'ORD-1' })).toEqual(ORDER);
    expect(await service.getOrderById(ORDER.id)).toEqual(ORDER);
    const query = { page: 2, perPage: 5, q: 'ord' };
    expect(await service.listOrders(query)).toEqual({ records: [ORDER], total: 1 });
    expect(listQuery).toEqual(query);
  });

  it('updates, soft-deletes and restores headers', async () => {
    const service = serviceWith({
      updateById: async () => ({ ...ORDER, note: 'x' }),
      softDeleteById: async () => ORDER,
      restoreById: async () => ORDER,
    });

    expect((await service.updateOrder(ORDER.id, { note: 'x' })).note).toBe('x');
    await service.deleteOrder(ORDER.id);
    expect(await service.restoreOrder(ORDER.id)).toEqual(ORDER);
  });

  it('maps a missing header to NotFoundError on every header operation', async () => {
    const service = serviceWith({
      findById: async () => null,
      updateById: async () => null,
      softDeleteById: async () => null,
      restoreById: async () => null,
    });

    await expect(service.getOrderById(ORDER.id)).rejects.toThrow(NotFoundError);
    await expect(service.updateOrder(ORDER.id, { note: 'x' })).rejects.toThrow(NotFoundError);
    await expect(service.deleteOrder(ORDER.id)).rejects.toThrow(NotFoundError);
    await expect(service.restoreOrder(ORDER.id)).rejects.toThrow(NotFoundError);
  });

  it('lists, adds, updates, deletes and syncs items through the header', async () => {
    const calls: string[] = [];
    const service = serviceWith(
      {},
      {
        findAllForParent: async (headerId) => {
          calls.push(`list:${headerId}`);
          return [ITEM];
        },
        createForParent: async (headerId) => {
          calls.push(`add:${headerId}`);
          return ITEM;
        },
        updateForParent: async (headerId, itemId) => {
          calls.push(`update:${headerId}:${itemId}`);
          return { ...ITEM, quantity: 5 };
        },
        deleteForParent: async (headerId, itemId) => {
          calls.push(`delete:${headerId}:${itemId}`);
          return true;
        },
        syncForParent: async (headerId, items) => {
          calls.push(`sync:${headerId}:${String(items.length)}`);
          return [ITEM];
        },
      },
    );

    expect(await service.listItems(ORDER.id)).toEqual([ITEM]);
    expect(await service.addItem(ORDER.id, { description: 'Widget', quantity: 2 })).toEqual(ITEM);
    expect((await service.updateItem(ORDER.id, ITEM.id, { quantity: 5 })).quantity).toBe(5);
    await service.deleteItem(ORDER.id, ITEM.id);
    expect(
      await service.syncItems(ORDER.id, {
        items: [{ id: ITEM.id, description: 'W', quantity: 1 }],
      }),
    ).toEqual([ITEM]);
    expect(calls).toEqual([
      `list:${ORDER.id}`,
      `add:${ORDER.id}`,
      `update:${ORDER.id}:${ITEM.id}`,
      `delete:${ORDER.id}:${ITEM.id}`,
      `sync:${ORDER.id}:1`,
    ]);
  });

  it('maps an item missing under the header to NotFoundError', async () => {
    const service = serviceWith(
      {},
      { updateForParent: async () => null, deleteForParent: async () => false },
    );

    await expect(service.updateItem(ORDER.id, ITEM.id, { quantity: 1 })).rejects.toThrow(
      NotFoundError,
    );
    await expect(service.deleteItem(ORDER.id, ITEM.id)).rejects.toThrow(NotFoundError);
  });
});

// files:start
describe('OrdersService.orderPdf (D137)', () => {
  const bytesOf = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> =>
    new Uint8Array(await new Response(stream).arrayBuffer());
  const request = new Request('http://localhost/orders/x/pdf');

  it('is the order with its items: a table over pages, its header on each, the pages numbered', async () => {
    const items = Array.from({ length: 90 }, (_, index) => ({
      ...ITEM,
      description: `Widget ${String(index + 1)}`,
      quantity: index + 1,
    }));
    const service = serviceWith(
      { findById: async () => ({ ...ORDER, note: 'Kirim sebelum Jumat' }) },
      { findAllForParent: async () => items },
    );

    const download = await service.orderPdf(ORDER.id, { timezone: 'Asia/Jakarta' }, request);

    expect(download).toMatchObject({ contentType: 'application/pdf', fileName: 'order-ORD-1.pdf' });
    const pages = await pdfText(await bytesOf(download.stream()));
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((page, index) => {
      expect(page).toContain('No. Description Quantity');
      expect(page).toContain(`Page ${String(index + 1)} of ${String(pages.length)}`);
    });
    expect(pages[0]).toContain('Order ORD-1');
    // 03:00 UTC is 10:00 in Jakarta.
    expect(pages[0]).toContain('Created 2026-10-05 10:00 (Asia/Jakarta)');
    expect(pages[0]).toContain('Kirim sebelum Jumat');
    const all = pages.join('\n');
    expect(all).toContain('90 Widget 90 90');
    expect(all).toContain(`Total ${String((90 * 91) / 2)}`);
  });

  it('is the 404 of the order before any job starts', async () => {
    let itemsRead = false;
    const service = serviceWith(
      { findById: async () => null },
      {
        findAllForParent: async () => {
          itemsRead = true;
          return [];
        },
      },
    );
    await expect(service.orderPdf(ORDER.id, { timezone: 'UTC' }, request)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(itemsRead).toBe(false);
  });
});
// files:end
