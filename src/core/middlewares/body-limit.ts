import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { matchRoutePattern } from '../../utils/route-match.util';
import { PayloadTooLargeError } from '../errors';

/** A route whose body may have another size than `HTTP_BODY_LIMIT_BYTES` (D134), e.g. an upload. */
export interface RouteBodyLimit {
  readonly method: 'POST' | 'PUT' | 'PATCH';
  /** Relative to the versioned API root (`<API_BASE_PATH>/v1`); `:param` allowed. */
  readonly path: string;
  readonly maxBytes: number;
}

/**
 * Rejects bodies over `maxBytes` with 413 `ERR_PAYLOAD_TOO_LARGE` in the standard envelope — by
 * `Content-Length` up front, or while reading when the length is not declared. Such a body is read
 * into memory first, before anybody is authenticated: for small limits only.
 */
export const bodySizeLimit = (maxBytes: number): MiddlewareHandler =>
  bodyLimit({
    maxSize: maxBytes,
    onError: () => {
      throw new PayloadTooLargeError();
    },
  });

/**
 * The same limit for a body that is not held in memory: without a declared length it is counted
 * while the handler reads it, and reading fails with the 413 once it is too long.
 */
const streamedBodyLimit =
  (maxBytes: number): MiddlewareHandler =>
  async (c, next) => {
    const { raw } = c.req;
    if (raw.body === null) return next();

    const declared = raw.headers.has('transfer-encoding')
      ? null
      : raw.headers.get('content-length');
    if (declared !== null) {
      if (Number(declared) > maxBytes) throw new PayloadTooLargeError();
      return next();
    }

    let size = 0;
    const counted = raw.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform: (chunk, controller): void => {
          size += chunk.byteLength;
          if (size > maxBytes) controller.error(new PayloadTooLargeError());
          else controller.enqueue(chunk);
        },
      }),
    );
    c.req.raw = new Request(raw, { body: counted, duplex: 'half' } as RequestInit);
    return next();
  };

/** `maxBytes` for every route, except the ones in `routes`, which have a limit of their own. */
export const bodySizeLimits = (
  maxBytes: number,
  basePath: string,
  routes: readonly RouteBodyLimit[],
): MiddlewareHandler => {
  const general = bodySizeLimit(maxBytes);
  const own = routes.map((route) => ({ ...route, limit: streamedBodyLimit(route.maxBytes) }));
  return async (c, next) => {
    const route = own.find(
      ({ method, path }) =>
        method === c.req.method && matchRoutePattern(`${basePath}${path}`, c.req.path),
    );
    return (route?.limit ?? general)(c, next);
  };
};
