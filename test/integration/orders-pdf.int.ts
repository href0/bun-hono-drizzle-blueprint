import { beforeAll, describe, expect, it } from 'bun:test';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/core/security/jwt';
import { UsersRepository } from '../../src/modules/users/users.repository';
import { asActor, unique } from '../helpers/integration';
import { pdfText } from '../helpers/pdf-text';

/**
 * Example module — one order with its items as a PDF (wave 4 step 6, D137), through createApp() on
 * a real PostgreSQL and a real job of its own (D136). Removed with the examples, or with the files,
 * by `bun run setup <name>`.
 */

const app = createApp({
  permissionLookup: () => Promise.resolve({ superAdmin: true, permissions: [] }),
});

const signUp = async () => {
  const user = await asActor(() =>
    new UsersRepository().create({
      email: `${unique('pdf')}@example.com`,
      fullName: 'Order Clerk',
      passwordHash: 'not-a-real-hash',
    }),
  );
  const { token } = await signAccessToken({ userId: user.id });
  return (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body !== undefined) headers.set('Content-Type', 'application/json');
    return app.request(`/api/v1${path}`, { ...init, headers });
  };
};

describe('the PDF of an order', () => {
  let request: Awaited<ReturnType<typeof signUp>>;
  let order: { id: string; code: string };

  beforeAll(async () => {
    request = await signUp();
    const code = unique('ORD');
    const created = await request('/orders', {
      method: 'POST',
      body: JSON.stringify({ code, note: 'Antar ke gudang Bekasi' }),
    });
    order = { id: ((await created.json()) as { data: { id: string } }).data.id, code };
    const items = Array.from({ length: 70 }, (_, index) => ({
      description: index === 0 ? 'Беспроводная мышь' : `Barang ${String(index + 1)}`,
      quantity: 2,
    }));
    const saved = await request(`/orders/${order.id}/items`, {
      method: 'PUT',
      body: JSON.stringify({ items }),
    });
    expect(saved.status).toBe(200);
  });

  it('is a PDF of the order and every item, over pages that repeat the header', async () => {
    const res = await request(`/orders/${order.id}/pdf?timezone=Asia/Jakarta`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/pdf');
    expect(res.headers.get('Content-Disposition')).toStartWith(
      `attachment; filename="order-${order.code}.pdf"`,
    );
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const pages = await pdfText(new Uint8Array(await res.arrayBuffer()));
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((page, index) => {
      expect(page).toContain('No. Description Quantity');
      expect(page).toContain(`Page ${String(index + 1)} of ${String(pages.length)}`);
    });
    expect(pages[0]).toContain(`Order ${order.code}`);
    expect(pages[0]).toContain('(Asia/Jakarta)');
    expect(pages[0]).toContain('Antar ke gudang Bekasi');
    const all = pages.join('\n');
    expect(all).toContain('1 Беспроводная мышь 2');
    expect(all).toContain('70 Barang 70 2');
    expect(all).toContain('Total 140');
  });

  it('is the same 404 as the order, for one that does not exist or was deleted', async () => {
    const missing = await request('/orders/0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9f/pdf');
    expect(missing.status).toBe(404);

    const code = unique('ORD');
    const created = await request('/orders', { method: 'POST', body: JSON.stringify({ code }) });
    const { id } = ((await created.json()) as { data: { id: string } }).data;
    expect((await request(`/orders/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await request(`/orders/${id}/pdf`)).status).toBe(404);
  });

  it('refuses a zone that does not exist', async () => {
    const res = await request(`/orders/${order.id}/pdf?timezone=Mars/Olympus`);
    expect(res.status).toBe(400);
  });
});
