import { Hono } from 'hono';
import { z } from 'zod';
import { secureHeaders } from 'hono/secure-headers';
import packageJson from '../package.json';
import { appConfig, httpConfig } from './config';
import {
  asyncHandler,
  authenticate,
  bodySizeLimit,
  corsMiddleware,
  globalErrorHandler,
  loggerMiddleware,
  notFoundHandler,
  isUnderPath,
  permissionContext,
  rateLimit,
  rejectionLimit,
  requestContextMiddleware,
  requireVerifiedWebhook,
  webhookAuth,
  type WebhookVendor,
} from './core/middlewares';
import { I18N_MESSAGES } from './core/i18n';
import {
  buildOpenApiDocument,
  describeEndpoint,
  mountApiDocs,
  permissionEndpointsOf,
  type ApiDocsInfo,
  type OpenApiDocument,
  type SecurityRules,
} from './core/openapi';
// partner:start
import { partnerChannel } from './core/partner';
// partner:end
import type { InboundChannel } from './core/security/inbound-channel';
import { isPublicRoute, type PublicRoute } from './core/security/public-routes';
import { ApiResponse } from './core/response';
import type { PermissionEndpoints, PermissionLookup } from './core/security/rbac';
import { AUTH_PUBLIC_ROUTES, authRoutes } from './modules/auth/auth.routes';
import { healthRoutes } from './modules/health/health.routes';
import { rbacPermissionsRouter } from './modules/rbac/rbac-permissions.routes';
import { rbacMeRouter } from './modules/rbac/rbac-me.routes';
import { rbacRolesRouter } from './modules/rbac/rbac-roles.routes';
import { rbacUserAccessRouter } from './modules/rbac/rbac-user-access.routes';
import { rbacService } from './modules/rbac/rbac.service';
// partner:start
import { partnerCredentialRoutes } from './modules/partner-credentials/partner-credentials.routes';
import { partnerCredentialsService } from './modules/partner-credentials/partner-credentials.service';
import { partnerGatewayRoutes } from './modules/partner-gateway/partner-gateway.partner.routes';
// partner:end
import { userRoutes } from './modules/users/users.routes';
// Example outbound module (JSONPlaceholder → /users/:id/external-posts): removed by `bun run setup <name>` unless --keep-examples.
import { userPostRoutes } from './modules/user-posts/user-posts.routes';
// Example module (header + detail): removed by `bun run setup <name>` unless --keep-examples.
import { ordersRouter } from './modules/orders/orders.routes';
// Example vendor webhook (Demo Pay → payment-notifications): removed by `bun run setup <name>` unless --keep-examples.
import { demoPayWebhook } from './integrations/demo-pay/demo-pay.webhook';
import { paymentNotificationWebhookRoutes } from './modules/payment-notifications/payment-notifications.webhook.routes';
// Example modules (parent + dependents 1:N / 1:1): removed by `bun run setup <name>` unless --keep-examples.
import { projectsRouter } from './modules/projects/projects.routes';
import {
  projectTasksParentRouter,
  projectTasksRouter,
} from './modules/projects/project-tasks/project-tasks.routes';
import {
  projectBudgetsParentRouter,
  projectBudgetsRouter,
} from './modules/projects/project-budgets/project-budgets.routes';
// scaffold:imports — `bun run scaffold` adds module and vendor imports above this line; keep it.

/**
 * Vendors whose webhooks this API accepts (D23): each gets its verifier on
 * `<API_BASE_PATH>/webhooks/<vendor>/*`. A webhook route of an unlisted vendor answers 401.
 */
export const WEBHOOK_VENDORS: readonly WebhookVendor[] = [demoPayWebhook];

/**
 * Versioned routes whose callers prove themselves in another way than an access token (D103): the
 * one list the rate limits, the guards, `authenticate()` and the OpenAPI document read. A route
 * of a channel that is not listed here needs an access token like any other.
 */
export const INBOUND_CHANNELS: readonly InboundChannel[] = [
  // partner:start
  partnerChannel({ lookup: (apiKeyHash) => partnerCredentialsService.findForGateway(apiKeyHash) }),
  // partner:end
];

/**
 * The only versioned routes reachable without an access token (D7, D105), relative to
 * `<API_BASE_PATH>/v1`: the one list `authenticate()` and the OpenAPI document read. A route added
 * without an entry here is protected, never accidentally open (test/default-deny.e2e.test.ts); an
 * entry that also matches a guarded route fails test/route-permissions.e2e.test.ts. Routes outside
 * `/v1` (health probes, API docs, `/`) are public by design.
 */
export const PUBLIC_ROUTES: readonly PublicRoute[] = [...AUTH_PUBLIC_ROUTES];

const serviceInfoSchema = z.object({
  name: z.string(),
  environment: z.enum(['development', 'production', 'test']),
  version: z.string(),
});

export interface AppOptions {
  /**
   * Resolves a user's effective permissions for `requirePermission()` (D49); default: the RBAC
   * module (database + per-user cache). Tests of a module's contract pass a fixed one.
   */
  permissionLookup?: PermissionLookup;
}

const rbacLookup: PermissionLookup = (userId) => rbacService.getEffectivePermissions(userId);

/** Pipeline order: docs/standards/bootstrap.md §3. */
export const createApp = ({ permissionLookup = rbacLookup }: AppOptions = {}): Hono => {
  const app = new Hono();
  const basePath = appConfig.API_BASE_PATH;
  const healthPath = `${basePath}/health`;
  const webhooksPath = `${basePath}/webhooks`;
  const v1Path = `${basePath}/v1`;
  /** Prefixes whose callers authenticate themselves (their own quotas, bursts of retries). */
  const selfAuthenticatedPaths = [
    webhooksPath,
    ...INBOUND_CHANNELS.map(({ prefix }) => `${v1Path}${prefix}`),
  ];

  // 1–2. Request context (request ID, locale, trusted client IP) and request logging
  app.use('*', requestContextMiddleware());
  app.use('*', loggerMiddleware());

  // 3–4. Security headers; CORS only when CORS_ORIGINS lists origins (empty = no CORS headers)
  app.use('*', secureHeaders());
  if (httpConfig.CORS_ORIGINS.length > 0) {
    app.use('*', corsMiddleware(httpConfig.CORS_ORIGINS));
  }

  // 5. Body size limit → 413 in the standard error envelope
  app.use('*', bodySizeLimit(httpConfig.HTTP_BODY_LIMIT_BYTES));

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
  for (const vendor of WEBHOOK_VENDORS) {
    app.use(`${webhooksPath}/${vendor.vendor}/*`, webhookAuth(vendor));
  }
  app.use(`${webhooksPath}/*`, requireVerifiedWebhook());
  app.route(`${webhooksPath}/${demoPayWebhook.vendor}`, paymentNotificationWebhookRoutes);
  // scaffold:webhook-routes — `bun run scaffold` adds webhook receivers above this line; keep it.

  // 8. Inbound channels: each guard verifies its callers instead of an access token
  for (const { prefix, guard } of INBOUND_CHANNELS) {
    app.use(`${v1Path}${prefix}/*`, guard(`${v1Path}${prefix}`));
  }

  // The OpenAPI document (same rules as the guards below), built once on first use: served at
  // <base>/docs when enabled, and read for the endpoints each permission opens (D47) — always.
  const docsInfo: ApiDocsInfo = {
    title: appConfig.APP_NAME,
    version: packageJson.version,
    description: packageJson.description,
  };
  const docsSecurity: SecurityRules = {
    requiresAuthentication: (method, path) =>
      path.startsWith(`${v1Path}/`) &&
      !isPublicRoute(PUBLIC_ROUTES, method, path.slice(v1Path.length).replace(/\{(\w+)\}/g, ':$1')),
    inbound: { basePath: v1Path, channels: INBOUND_CHANNELS },
    webhooks: { pathPrefix: webhooksPath, vendors: WEBHOOK_VENDORS },
  };
  let apiDocument: Promise<OpenApiDocument> | undefined;
  const documentOf = (): Promise<OpenApiDocument> =>
    (apiDocument ??= buildOpenApiDocument(app, docsInfo, docsSecurity));
  let endpoints: Promise<PermissionEndpoints> | undefined;
  const permissionEndpoints = (): Promise<PermissionEndpoints> =>
    (endpoints ??= documentOf().then(permissionEndpointsOf));

  // 9. Default-deny: every versioned route needs an access token, except PUBLIC_ROUTES and the
  //    callers an inbound channel above already verified
  app.use(
    `${v1Path}/*`,
    authenticate({ basePath: v1Path, publicRoutes: PUBLIC_ROUTES, channels: INBOUND_CHANNELS }),
  );
  //    … and the user's permissions, resolved once per request by the routes that check one (D49)
  app.use(
    `${v1Path}/*`,
    permissionContext({ lookup: permissionLookup, endpoints: permissionEndpoints }),
  );

  // 10. Versioned API — the version is code, not configuration (a new version = a new router)
  const v1 = new Hono();
  v1.route('/auth', authRoutes);
  v1.route('/users', userRoutes);
  v1.route('/roles', rbacRolesRouter);
  v1.route('/permissions', rbacPermissionsRouter);
  v1.route('/users', rbacUserAccessRouter);
  v1.route('/me', rbacMeRouter);
  v1.route('/users', userPostRoutes);
  // partner:start
  v1.route('/partner-credentials', partnerCredentialRoutes);
  v1.route('/partner', partnerGatewayRoutes);
  // partner:end
  v1.route('/orders', ordersRouter);
  v1.route('/projects', projectsRouter);
  v1.route('/projects/:projectId/tasks', projectTasksParentRouter);
  v1.route('/project-tasks', projectTasksRouter);
  v1.route('/projects/:projectId/budget', projectBudgetsParentRouter);
  v1.route('/project-budgets', projectBudgetsRouter);
  // scaffold:v1-routes — `bun run scaffold` adds versioned routes above this line; keep it.
  app.route(v1Path, v1);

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
            name: appConfig.APP_NAME,
            environment: appConfig.NODE_ENV,
            version: packageJson.version,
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
    info: docsInfo,
    document: documentOf,
  });

  // 11. Error and 404 handlers
  app.onError(globalErrorHandler);
  app.notFound(notFoundHandler);

  return app;
};
