import { describe, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { z } from 'zod';
import { bodySizeLimit, bodySizeLimits } from './body-limit';
import { globalErrorHandler } from './error-handler';
import { validate } from './validate';

const buildApp = (): Hono => {
  const app = new Hono();
  app.use('*', bodySizeLimit(64));
  app.post('/echo', validate({ body: z.object({ note: z.string() }) }), (c) => c.text('ok'));
  app.onError(globalErrorHandler);
  return app;
};

const json = (note: string): string => JSON.stringify({ note });

const streamOf = (text: string): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });

describe('bodySizeLimit', () => {
  const app = buildApp();

  it('lets a body within the limit through', async () => {
    const res = await app.request('/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: json('small'),
    });
    expect(res.status).toBe(200);
  });

  it('rejects an oversized body by Content-Length with 413 ERR_PAYLOAD_TOO_LARGE', async () => {
    const res = await app.request('/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: json('x'.repeat(100)),
    });
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string; type: string } };
    expect(body.error).toMatchObject({ code: 'ERR_PAYLOAD_TOO_LARGE', type: 'PAYLOAD_TOO_LARGE' });
  });

  it('rejects an oversized streamed body without Content-Length', async () => {
    const res = await app.request('/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: streamOf(json('x'.repeat(100))),
      duplex: 'half',
    } as RequestInit);
    expect(res.status).toBe(413);
  });
});

describe('bodySizeLimits: a route with a limit of its own (D134)', () => {
  const app = new Hono();
  app.use(
    '*',
    bodySizeLimits(64, '/v1', [{ method: 'POST', path: '/uploads/:id', maxBytes: 200 }]),
  );
  app.all('/v1/*', async (c) => c.json({ size: (await c.req.raw.arrayBuffer()).byteLength }));
  app.onError(globalErrorHandler);

  const send = async (
    path: string,
    size: number,
    { method = 'POST', declared = true } = {},
  ): Promise<number> => {
    const text = 'x'.repeat(size);
    const res = await app.request(path, {
      method,
      headers: declared ? { 'Content-Length': String(size) } : {},
      body: declared ? text : streamOf(text),
      duplex: 'half',
    } as RequestInit);
    if (res.status === 200) expect(await res.json()).toEqual({ size });
    return res.status;
  };

  it('has its own limit, with and without a declared length', async () => {
    for (const declared of [true, false]) {
      expect(await send('/v1/uploads/1', 200, { declared })).toBe(200);
      expect(await send('/v1/uploads/1', 201, { declared })).toBe(413);
    }
  });

  it('leaves every other route, method and look-alike path at the general limit', async () => {
    for (const declared of [true, false]) {
      expect(await send('/v1/other', 65, { declared })).toBe(413);
      expect(await send('/v1/uploads/1', 65, { declared, method: 'PUT' })).toBe(413);
      expect(await send('/v1/uploads/1/more', 65, { declared })).toBe(413);
      expect(await send('/v1/uploads', 65, { declared })).toBe(413);
    }
  });

  it('a request without a body passes', async () => {
    expect((await app.request('/v1/uploads/1', { method: 'POST' })).status).toBe(200);
  });

  it('is read by the handler piece by piece, not before it', async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller): void {
        pulled += 1;
        controller.enqueue(new Uint8Array(10));
      },
    });
    const late = new Hono();
    late.use('*', bodySizeLimits(64, '', [{ method: 'POST', path: '/up', maxBytes: 1_000_000 }]));
    late.post('/up', (c) => c.text('refused before reading', 403));
    const res = await late.request('/up', {
      method: 'POST',
      body: endless,
      duplex: 'half',
    } as RequestInit);
    expect(res.status).toBe(403);
    expect(pulled).toBeLessThan(10);
  });

  it('a JSON body that is too long for such a route is a 413, not malformed JSON', async () => {
    const json413 = new Hono();
    json413.use('*', bodySizeLimits(64, '', [{ method: 'POST', path: '/big', maxBytes: 100 }]));
    json413.post('/big', validate({ body: z.object({ note: z.string() }) }), (c) => c.text('ok'));
    json413.onError(globalErrorHandler);
    const res = await json413.request('/big', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: streamOf(json('x'.repeat(200))),
      duplex: 'half',
    } as RequestInit);
    expect(res.status).toBe(413);
  });
});
