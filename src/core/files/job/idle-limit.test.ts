import { afterAll, describe, expect, it } from 'bun:test';
import { Hono } from 'hono';
// The public name, as a module of the project imports it (`src/core/files`).
import { withoutIdleLimit } from '..';

/**
 * Longer than the idle limit of the server below, as a job in line or at work can be. Bun checks
 * that limit every 4 seconds or so: an `idleTimeout` of 2 cuts a silent request after about 4 s.
 */
const WORK_MS = 5500;

const app = new Hono();
app.get('/lifted', (c) =>
  withoutIdleLimit(c, async () => {
    await Bun.sleep(WORK_MS);
    return c.text('done');
  }),
);
app.get('/at-once', (c) => withoutIdleLimit(c, () => Promise.resolve(c.text('done'))));
app.get('/kept', async (c) => {
  await Bun.sleep(WORK_MS);
  return c.text('done');
});

// The idle limit of `src/index.ts` is Bun's 10 seconds; 2 seconds here keep the test short.
const server = Bun.serve({ port: 0, idleTimeout: 2, fetch: app.fetch });
afterAll(async () => {
  await server.stop(true);
});

/** The answer, or `cut` when the server ended the request without one. */
const answerOf = async (path: string): Promise<string> => {
  try {
    return await (await fetch(new URL(path, server.url))).text();
  } catch {
    return 'cut';
  }
};

describe('withoutIdleLimit', () => {
  it(
    'lets a request without a body wait for work longer than the idle limit, which cuts it otherwise',
    async () => {
      const [lifted, kept] = await Promise.all([answerOf('/lifted'), answerOf('/kept')]);
      expect(lifted).toBe('done');
      expect(kept).toBe('cut');
    },
    { timeout: 15_000 },
  );

  it('does nothing where there is no Bun server (`app.request()` of tests)', async () => {
    const response = await app.request('/at-once');
    expect(await response.text()).toBe('done');
  });
});
