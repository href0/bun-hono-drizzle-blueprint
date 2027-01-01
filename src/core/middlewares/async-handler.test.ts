import { describe, expect, it, spyOn } from 'bun:test';
import { Hono } from 'hono';
import { logger } from '../logger';
import { ApiResponse } from '../response/api-response';
import { DownloadResponse } from '../response/download-response';
import { asyncHandler, type PureHandler } from './async-handler';

describe('asyncHandler (Unit)', () => {
  it('should serialize an ApiResponse with its status code', async () => {
    const app = new Hono();
    app.get(
      '/',
      asyncHandler(() => Promise.resolve(new ApiResponse({ itemCount: 1 }, 'Created', 201))),
    );

    const res = await app.request('/');

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      success: true,
      status_code: 201,
      message: 'Created',
      data: { item_count: 1 },
    });
  });

  it('should pass through a result that is not an ApiResponse', async () => {
    const app = new Hono();
    const rawHandler = (() =>
      Promise.resolve(new Response('raw', { status: 202 }))) as unknown as PureHandler;
    app.get('/', asyncHandler(rawHandler));

    const res = await app.request('/');

    expect(res.status).toBe(202);
    expect(await res.text()).toBe('raw');
  });

  it('sends a DownloadResponse through its body, which logs a source that fails on the way', async () => {
    const error = spyOn(logger, 'error').mockImplementation(() => undefined);
    try {
      const app = new Hono();
      const reason = new Error('gone');
      app.get(
        '/',
        asyncHandler(() =>
          Promise.resolve(
            new DownloadResponse({
              contentType: 'text/csv',
              fileName: 'a.csv',
              disposition: 'inline',
              stream: () =>
                new ReadableStream<Uint8Array>({
                  pull: (controller) => {
                    controller.error(reason);
                  },
                }),
            }),
          ),
        ),
      );

      const res = await app.request('/');

      expect(res.headers.get('Content-Disposition')).toStartWith('attachment; ');
      expect(await res.text().catch((failure: unknown) => failure)).toBe(reason);
      expect(error).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
    }
  });
});
