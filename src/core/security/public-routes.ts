import { matchRoutePattern } from '../../utils/route-match.util';

export interface PublicRoute {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Relative to the versioned API root (`<API_BASE_PATH>/v1`); `:param` and a trailing `*` allowed. */
  readonly path: string;
}

/**
 * Whether a versioned route is reachable without an access token (D7: default-deny). The list is
 * the application's: `PUBLIC_ROUTES` in `src/app.ts` (D105), which `authenticate()` and the
 * OpenAPI document both read. `HEAD` is answered by `GET` handlers, so a public `GET` is public for
 * `HEAD` too.
 */
export const isPublicRoute = (
  routes: readonly PublicRoute[],
  method: string,
  path: string,
): boolean =>
  routes.some(
    (route) =>
      (route.method === method || (method === 'HEAD' && route.method === 'GET')) &&
      matchRoutePattern(route.path, path),
  );
