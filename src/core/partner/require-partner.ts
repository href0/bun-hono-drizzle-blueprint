import type { MiddlewareHandler } from 'hono';
import { ForbiddenError } from '../errors';
import { documentsForbidden } from '../middlewares/require-permission';
import { currentPartner } from './partner-auth';
import { PARTNER_ERRORS } from './partner.errors';
import { PARTNER_MESSAGES } from './partner.messages';

/**
 * Allows a partner route only to the given partner codes (D27), on top of the credential's
 * `allowed_routes`: an admin who grants the pattern to another partner by mistake still does not
 * open the route. Another partner → 403 `ERR_PARTNER_ROUTE_FORBIDDEN` (documented in OpenAPI).
 * Runs after `partnerAuth()`; without a verified partner it answers 401.
 */
export const requirePartner = (...codes: [string, ...string[]]): MiddlewareHandler =>
  documentsForbidden(
    async (_c, next) => {
      if (!codes.includes(currentPartner().code)) {
        throw new ForbiddenError(PARTNER_MESSAGES.ROUTE_FORBIDDEN, {
          code: PARTNER_ERRORS.PARTNER_ROUTE_FORBIDDEN,
        });
      }
      await next();
    },
    PARTNER_ERRORS.PARTNER_ROUTE_FORBIDDEN,
    codes.map((code) => `partner:${code}`),
  );
