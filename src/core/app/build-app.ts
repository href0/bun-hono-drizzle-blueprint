import { Hono } from 'hono';
import { z } from 'zod';
import { secureHeaders } from 'hono/secure-headers';
import { appConfig, httpConfig } from '../../config/platform';
import { I18N_MESSAGES } from '../i18n';
import {
  asyncHandler,
  authenticate,
  bodySizeLimits,
  corsMiddleware,
  globalErrorHandler,
  isUnderPath,
  loggerMiddleware,
  notFoundHandler,
  permissionContext,
  rateLimit,
  rejectionLimit,
  requestContextMiddleware,
  requireVerifiedWebhook,
  webhookAuth,
  type RouteBodyLimit,
  type WebhookVendor,
} from '../middlewares';
import {
  buildOpenApiDocument,
  describeEndpoint,
  mountApiDocs,
  permissionEndpointsOf,
  type ApiDocsInfo,
  type OpenApiDocument,
  type SecurityRules,
} from '../openapi';
import { ApiResponse } from '../response';
import type { InboundChannel } from '../security/inbound-channel';
import { isPublicRoute, type PublicRoute } from '../security/public-routes';
import type { PermissionEndpoints, PermissionLookup } from '../security/rbac';

const serviceInfoSchema = z.object({
  name: z.string(),
  environment: z.enum(['development', 'production', 'test']),
  version: z.string(),
});

/**
 * What a project states about its application (D106). Every part that opens or closes a route is
 * required: one that is forgotten is a type error, not a route that is missing or open.
 */
export interface AppParts {
  /** Title, version and description: the OpenAPI document and `GET /`. */
  info: ApiDocsInfo;
  /** Health probes, `<API_BASE_PATH>/health`: public and outside the rate limit. */
  healthRoutes: Hono;
  /** Vendors whose webhooks are accepted (D23), each with its verifier. */
  webhookVendors: readonly WebhookVendor[];
  /** The receivers, relative to `<API_BASE_PATH>/webhooks` (`/<vendor>`), behind those verifiers. */
  webhookRoutes: Hono;
  /** Versioned routes whose callers prove themselves without an access token (D103). */
  channels: readonly InboundChannel[];
  /** Versioned routes that need no access token (D105). */
  publicRoutes: readonly PublicRoute[];
  /** The versioned API, relative to `<API_BASE_PATH>/v1`; the version is code (R19). */
  v1Routes: Hono;
  /** Resolves a user's effective permissions for `requirePermission()` (D49). */
  permissionLookup: PermissionLookup;
  /**
   * Versioned routes whose body may have another size than `HTTP_BODY_LIMIT_BYTES` (D134). Left
   * out = none: every route has the general limit.
   */
  bodyLimits?: readonly RouteBodyLimit[];
}

/**
 * The request pipeline of the platform around the parts of a project: middleware, guards, documents
 * and error handlers, in an order the project does not choose (docs/standards/bootstrap.md §3).
 */
export const buildApp = ({
  info,
  healthRoutes,
  webhookVendors,
  webhookRoutes,
  channels,
  publicRoutes,
  v1Routes,
  permissionLookup,
  bodyLimits = [],
}: AppParts): Hono => {
  const app = new Hono();
  const basePath = appConfig.API_BASE_PATH;
  const healthPath = `${basePath}/health`;
  const webhooksPath = `${basePath}/webhooks`;
  const v1Path = `${basePath}/v1`;
  /** Prefixes whose callers authenticate themselves (their own quotas, bursts of retries). */
  const selfAuthenticatedPaths = [
    webhooksPath,
    ...channels.map(({ prefix }) => `${v1Path}${prefix}`),
  ];

  // 1–2. Request context (request ID, locale, trusted client IP) and request logging
  app.use('*', requestContextMiddleware());
  app.use('*', loggerMiddleware());

  // 3–4. Security headers, except one the handler set itself (`DownloadResponse`); CORS only when CORS_ORIGINS lists origins (empty = no CORS headers)
  app.use('*', secureHeaders({ overwrite: false }));
  if (httpConfig.CORS_ORIGINS.length > 0) {
    app.use('*', corsMiddleware(httpConfig.CORS_ORIGINS));
  }

  // 5. Body size limit → 413 in the standard error envelope; a route of `bodyLimits` has its own
  app.use('*', bodySizeLimits(httpConfig.HTTP_BODY_LIMIT_BYTES, v1Path, bodyLimits));

  // 6. Global rate limit per trusted client IP (Redis, fail-open). Exempt: probes, and the
  //    self-authenticated prefixes — per IP only their refused attempts are limited
  const limitWindow = {
    windowSeconds: httpConfig.RATE_LIMIT_WINDOW_SECONDS,
    max: httpConfig.RATE_LIMIT_MAX,
  };
  app.use(
    '*',
    rateLimit({
      ...limitWindow,
      keyPrefix: 'global',
      skip: isUnderPath(healthPath, ...selfAuthenticatedPaths),
    }),
  );
  for (const prefix of selfAuthenticatedPaths) {
    app.use(`${prefix}/*`, rejectionLimit({ ...limitWindow, keyPrefix: 'inbound-rejected' }));
  }

  // 7. Unversioned, public: health probes
  app.route(healthPath, healthRoutes);

  // 7b. Vendor webhooks — unversioned (the vendor owns the contract) and fail-closed: each vendor's
  //     verifier, then a guard that refuses anything under the prefix no verifier accepted
  for (const vendor of webhookVendors) {
    app.use(`${webhooksPath}/${vendor.vendor}/*`, webhookAuth(vendor));
  }
  app.use(`${webhooksPath}/*`, requireVerifiedWebhook());
  app.route(webhooksPath, webhookRoutes);

  // 8. Inbound channels: each guard verifies its callers instead of an access token
  for (const { prefix, guard } of channels) {
    app.use(`${v1Path}${prefix}/*`, guard(`${v1Path}${prefix}`));
  }

  // The OpenAPI document (same rules as the guards below), built once on first use: served at
  // <base>/docs when enabled, and read for the endpoints each permission opens (D47) — always.
  const docsSecurity: SecurityRules = {
    requiresAuthentication: (method, path) =>
      path.startsWith(`${v1Path}/`) &&
      !isPublicRoute(publicRoutes, method, path.slice(v1Path.length).replace(/\{(\w+)\}/g, ':$1')),
    inbound: { basePath: v1Path, channels },
    webhooks: { pathPrefix: webhooksPath, vendors: webhookVendors },
  };
  let apiDocument: Promise<OpenApiDocument> | undefined;
  const documentOf = (): Promise<OpenApiDocument> =>
    (apiDocument ??= buildOpenApiDocument(app, info, docsSecurity));
  let endpoints: Promise<PermissionEndpoints> | undefined;
  const permissionEndpoints = (): Promise<PermissionEndpoints> =>
    (endpoints ??= documentOf().then(permissionEndpointsOf));

  // 9. Default-deny: every versioned route needs an access token, except publicRoutes and the
  //    callers an inbound channel above already verified
  app.use(`${v1Path}/*`, authenticate({ basePath: v1Path, publicRoutes, channels }));
  //    … and the user's permissions, resolved once per request by the routes that check one (D49)
  app.use(
    `${v1Path}/*`,
    permissionContext({ lookup: permissionLookup, endpoints: permissionEndpoints }),
  );

  // 10. Versioned API — the version is code, not configuration (a new version = a new router)
  app.route(v1Path, v1Routes);

  app.get(
    '/',
    describeEndpoint({
      tags: ['Service'],
      summary: 'Service identity: name, environment and version',
      response: {
        status: 200,
        description: 'Service is online',
        message: I18N_MESSAGES.SERVICE_ONLINE,
        data: serviceInfoSchema,
      },
    }),
    asyncHandler(() =>
      Promise.resolve(
        new ApiResponse(
          {
            name: info.title,
            environment: appConfig.NODE_ENV,
            version: info.version,
          },
          I18N_MESSAGES.SERVICE_ONLINE,
          200,
        ),
      ),
    ),
  );

  // OpenAPI JSON + reference UI (<base>/docs) — last, so the document sees every route
  mountApiDocs(app, {
    basePath,
    enabled: appConfig.API_DOCS_ENABLED,
    info,
    document: documentOf,
  });

  // 11. Error and 404 handlers
  app.onError(globalErrorHandler);
  app.notFound(notFoundHandler);

  return app;
};
