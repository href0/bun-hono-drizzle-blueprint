import type { MiddlewareHandler } from 'hono';
import {
  getAuthenticatedUser,
  setAuthenticatedUser,
  type AuthenticatedUser,
} from '../context/request-context';
import { UnauthorizedError } from '../errors';
import { verifyAccessToken, type VerifiedAccessToken } from '../security/jwt';
import { inboundChannelOf, type InboundChannel } from '../security/inbound-channel';
import { isPublicRoute, type PublicRoute } from '../security/public-routes';

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/;

export interface AuthenticateOptions {
  /** Where the middleware is mounted (`<API_BASE_PATH>/v1`); public routes are relative to it. */
  basePath: string;
  /** Routes other guards authenticate, mounted before this middleware (`INBOUND_CHANNELS`). */
  channels?: readonly InboundChannel[];
  /** Routes that need no token (`PUBLIC_ROUTES`); left out = none, so forgetting it closes them. */
  publicRoutes?: readonly PublicRoute[];
  verify?: (token: string) => Promise<VerifiedAccessToken>;
}

/**
 * Default-deny authentication (D7), mounted once for the whole versioned API. The `publicRoutes`
 * and callers an inbound channel verified pass through; every other request needs
 * `Authorization: Bearer <access token>`, which is verified (`verifyAccessToken`) and recorded in
 * the request context — actor `user:<id>`. Missing or malformed header → 401 `ERR_UNAUTHORIZED`; a rejected token →
 * 401 `ERR_AUTH_TOKEN_EXPIRED` / `ERR_AUTH_TOKEN_INVALID`.
 */
export const authenticate = ({
  basePath,
  channels = [],
  publicRoutes = [],
  verify = verifyAccessToken,
}: AuthenticateOptions): MiddlewareHandler => {
  return async (c, next) => {
    const path = c.req.path.startsWith(basePath) ? c.req.path.slice(basePath.length) : c.req.path;
    if (isPublicRoute(publicRoutes, c.req.method, path || '/')) {
      await next();
      return;
    }
    // A channel's routes are left to its guard, but only once that has verified the caller: without
    // it they need a bearer token like any other, so a missing guard closes them, never opens them.
    if (inboundChannelOf(channels, path)?.isVerified()) {
      await next();
      return;
    }

    // RFC 6750 §3: a 401 for a bearer-protected resource names the scheme (kept on the error response).
    const token = BEARER.exec(c.req.header('authorization') ?? '')?.at(1);
    if (token === undefined) {
      c.header('WWW-Authenticate', 'Bearer');
      throw new UnauthorizedError();
    }
    const verified = await verify(token).catch((error: unknown) => {
      c.header('WWW-Authenticate', 'Bearer error="invalid_token"');
      throw error;
    });
    setAuthenticatedUser({ id: verified.userId });
    await next();
  };
};

/** The caller verified by `authenticate()`; 401 on a route that is not behind it. */
export const currentUser = (): AuthenticatedUser => {
  const user = getAuthenticatedUser();
  if (!user) {
    throw new UnauthorizedError();
  }
  return user;
};
