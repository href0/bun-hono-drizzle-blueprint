import type { Context } from 'hono';

/** The idle limit `Bun.serve` gives a request when it is started without one, as `src/index.ts`. */
export const BUN_IDLE_TIMEOUT_SECONDS = 10;

/** Bun's server, as Hono hands it to a handler in `c.env`; absent in `app.request()` of tests. */
interface IdleTimer {
  timeout: (request: Request, seconds: number) => void;
}

const serverOf = (c: Context): IdleTimer | undefined => {
  const env = c.env as Partial<IdleTimer> | undefined;
  return typeof env?.timeout === 'function' ? (env as IdleTimer) : undefined;
};

/**
 * Runs `work` with Bun's idle limit lifted from the request of `c`, then gives it back. Bun ends a
 * request without a body (a `GET`) that stays silent for 10 seconds, long before a job in line or
 * at work reaches `FILES_JOB_TIMEOUT_SECONDS` (measured on Bun 1.5.0, wave 4 step 5); a request
 * with a body is not cut once its body arrived. The limit comes back for the answer itself: a
 * client that stops reading it is still cut. A server started with another `idleTimeout` gets 10 s.
 * For a request without a body only: the limit of a route in `BODY_LIMITS` replaces `c.req.raw`,
 * which Bun's server then no longer knows, so the call does nothing there.
 */
export const withoutIdleLimit = async <T>(c: Context, work: () => Promise<T>): Promise<T> => {
  const server = serverOf(c);
  server?.timeout(c.req.raw, 0);
  try {
    return await work();
  } finally {
    server?.timeout(c.req.raw, BUN_IDLE_TIMEOUT_SECONDS);
  }
};
