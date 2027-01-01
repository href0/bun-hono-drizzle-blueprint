import { Hono } from 'hono';
import packageJson from '../package.json';
import { appConfig } from './config';
// files:start
import { uploadConfig } from './config';
// files:end
import { buildApp } from './core/app';
import type { RouteBodyLimit, WebhookVendor } from './core/middlewares';
// partner:start
import { partnerChannel } from './core/partner';
// partner:end
import type { InboundChannel } from './core/security/inbound-channel';
import type { PublicRoute } from './core/security/public-routes';
import type { PermissionLookup } from './core/security/rbac';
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
// files:start
import { FILES_PUBLIC_ROUTES, filesRouter } from './modules/files/files.routes';
// files:end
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
import {
  projectCommentsParentRouter,
  projectCommentsRouter,
} from './modules/projects/project-comments/project-comments.routes';
// files:start
import {
  projectAttachmentsParentRouter,
  projectAttachmentsRouter,
} from './modules/projects/project-attachments/project-attachments.routes';
// files:end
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
export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  ...AUTH_PUBLIC_ROUTES,
  // files:start
  ...FILES_PUBLIC_ROUTES,
  // files:end
];

/**
 * Versioned routes whose body may have another size than `HTTP_BODY_LIMIT_BYTES` (D134), relative
 * to `<API_BASE_PATH>/v1`. Their body is not held in memory: the handler reads it piece by piece.
 */
export const BODY_LIMITS: readonly RouteBodyLimit[] = [
  // files:start
  { method: 'POST', path: '/files', maxBytes: uploadConfig.maxBytes },
  { method: 'POST', path: '/projects/:projectId/tasks/import', maxBytes: uploadConfig.maxBytes },
  // files:end
];

export interface AppOptions {
  /**
   * Resolves a user's effective permissions for `requirePermission()` (D49); default: the RBAC
   * module (database + per-user cache). Tests of a module's contract pass a fixed one.
   */
  permissionLookup?: PermissionLookup;
}

const rbacLookup: PermissionLookup = (userId) => rbacService.getEffectivePermissions(userId);

/**
 * The application: the parts of this project in the pipeline of the platform (`buildApp()`, D106).
 * A fresh app per call, so tests need no port.
 */
export const createApp = ({ permissionLookup = rbacLookup }: AppOptions = {}): Hono => {
  const v1 = new Hono();
  v1.route('/auth', authRoutes);
  v1.route('/users', userRoutes);
  v1.route('/roles', rbacRolesRouter);
  v1.route('/permissions', rbacPermissionsRouter);
  v1.route('/users', rbacUserAccessRouter);
  v1.route('/me', rbacMeRouter);
  v1.route('/users', userPostRoutes);
  // files:start
  v1.route('/files', filesRouter);
  // files:end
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
  v1.route('/projects/:projectId/comments', projectCommentsParentRouter);
  v1.route('/project-comments', projectCommentsRouter);
  // files:start
  v1.route('/projects/:projectId/attachments', projectAttachmentsParentRouter);
  v1.route('/project-attachments', projectAttachmentsRouter);
  // files:end
  // scaffold:v1-routes — `bun run scaffold` adds versioned routes above this line; keep it.

  // Receivers of the vendors above: each runs behind its vendor's verifier
  const webhooks = new Hono();
  webhooks.route(`/${demoPayWebhook.vendor}`, paymentNotificationWebhookRoutes);
  // scaffold:webhook-routes — `bun run scaffold` adds webhook receivers above this line; keep it.

  return buildApp({
    info: {
      title: appConfig.APP_NAME,
      version: packageJson.version,
      description: packageJson.description,
    },
    healthRoutes,
    webhookVendors: WEBHOOK_VENDORS,
    webhookRoutes: webhooks,
    channels: INBOUND_CHANNELS,
    publicRoutes: PUBLIC_ROUTES,
    v1Routes: v1,
    permissionLookup,
    bodyLimits: BODY_LIMITS,
  });
};
