# Bootstrap & Application Lifecycle

Read this file when: modifying `src/app.ts`, `src/core/app/` or `src/index.ts`, changing the middleware order, or handling startup and graceful shutdown.

---

## 1. Application factory (`src/app.ts`)

Two files, read them rather than a copy (D106):

- `src/app.ts` is the project's: the lists below, the routes of its modules and `createApp()`, which hands them to the platform.
- `src/core/app/build-app.ts` is the platform's: `buildApp(parts)` puts them in the pipeline of §3. It knows no module and no list of the project. Every part (`AppParts`) is required, so a forgotten one is a type error. A project edits it only for the two things `AppParts` has no place for yet ([decisions.md](../decisions.md) §3), and expects a conflict there when it takes an update:
  - **a middleware of its own**: placed in the order of §3, never before `requestContextMiddleware()`;
  - **a new API version** (`/v2`, R19): a part for its router, mounted after an `authenticate()` and a `permissionContext()` on its own prefix (those of §3 cover `/v1` only), and the prefix in `docsSecurity`. Without them its routes are open. Three tests walk `/v1` only and have to be extended to the new prefix: `test/default-deny.e2e.test.ts` and `test/openapi.e2e.test.ts` fail until they are (never list the routes as public instead), but `test/route-permissions.e2e.test.ts` stays green, and a `/v2` route without a permission guard is then open to every signed-in user (R89).

`createApp()` builds a fresh Hono app so tests instantiate it (`createApp().request(...)`) without ports or lifecycle leaks; the same factory serves production, so tests exercise the real pipeline.

- Paths derive from `API_BASE_PATH`: `<base>/health`, `<base>/webhooks`, `<base>/v1`.
- The partner gateway lives under `<base>/v1/partner`. <!-- partner -->
- `WEBHOOK_VENDORS` (exported) lists the vendor verifiers — the only place they are imported ([auth-and-inbound.md](auth-and-inbound.md) §5).
- `INBOUND_CHANNELS` (exported) lists the versioned routes whose callers prove themselves in another way than an access token (D103). The rate limits, the guards, `authenticate()` and the OpenAPI document read this one list, never a registration on import: who may enter is visible here.
- `PUBLIC_ROUTES` (exported) lists the versioned routes that need no access token (D105); `authenticate()` and the OpenAPI document read it. A module that ships public routes exports its part (`AUTH_PUBLIC_ROUTES`), the list here names them all.
- `BODY_LIMITS` (exported) lists the versioned routes whose body may have another size than `HTTP_BODY_LIMIT_BYTES` (D134, R102). Give it to a route that receives files or long imports, never to raise the limit of all: every other route, the login included, reads its body into memory before anybody is authenticated. The handler of a listed route reads `c.req.raw.body` piece by piece.
- The credential lookup of `partnerChannel()` is injected here from the `partner-credentials` service (modules never import each other). <!-- partner -->
- Modules register on the versioned router: `v1.route('/<module>', router)`, webhook receivers on `webhooks.route('/<vendor>', router)`: both routers are relative to their prefix, so a route cannot land outside the guards. `GET /` returns the service identity.
- `mountApiDocs()` runs after every route so the document sees them all; its `requiresAuthentication` reads the same public routes as `authenticate()`.

## 2. Server entry (`src/index.ts`)

Source of truth: `src/index.ts`. `bootstrap()`:

1. **PostgreSQL is fail-fast**: `SELECT 1`, then every migration of the code must have run (D116, [database.md](database.md) §4), then every permission of the code must be in the database (D49); on failure a `fatal` log that names what is missing and `process.exit(1)`. A role that may not read the migration table is refused too, with the missing `GRANT` (D118).
2. **Redis is fail-open**: connect + `PING`; on failure a `warn` and the server starts degraded while the client keeps reconnecting ([cache.md](cache.md) §4). The storage of files is checked the same way, without waiting for it: a storage that cannot be used is a `warn`, and only requests about files fail ([files.md](files.md) §3). <!-- files -->
<!-- no-files: 2. **Redis is fail-open**: connect + `PING`; on failure a `warn` and the server starts degraded while the client keeps reconnecting ([cache.md](cache.md) §4). -->
3. `Bun.serve({ port: PORT, fetch: createApp().fetch })`; the startup log carries the health and docs URLs.
4. **Graceful shutdown** on `SIGINT` / `SIGTERM` (`src/core/lifecycle/graceful-shutdown.ts`, D85):
   1. New connections are refused; running requests get up to `SHUTDOWN_TIMEOUT_SECONDS` (default 5) to finish. Idle kept-alive connections are closed at once (Bun ≥ 1.4), busy ones after their answer, which carries `Connection: close` so that a load balancer stops reusing the connection. A connection that has sent only part of a request counts as running, up to the same limit.
   2. Only then `sqlClient.end({ timeout: 3 })` and `closeRedisClient()` (falls back to `disconnect()` when `QUIT` is refused), then exit.
   3. Requests over the limit are cut by the exit. A second signal ends the waiting at once.

   The whole shutdown takes at most the limit + 3 s and must stay below what the platform waits before `SIGKILL` ([deployment.md](../deployment.md) §3).

`src/index.ts` is the one coverage exclusion (process bootstrap). It is proven by running it instead: the CI job `docker` starts the production image until it is healthy (R79), and `bun run acceptance` starts the server of a generated project, calls it and stops it (R81); `test/integration/shutdown.int.ts` sends it a real `SIGTERM` while a request runs, and `startup.int.ts` starts it on databases it must refuse: never migrated, a migration behind, one passed over, no right to read.

---

## 3. Mandatory Middleware Pipeline Order

Source of truth: `buildApp()` in `src/core/app/build-app.ts`.

| Order | Middleware | Purpose |
|---|---|---|
| 1 | `requestContextMiddleware()` | Request ID (safe inbound `X-Request-ID` or UUID v7), locale (`Accept-Language`), trusted client IP (`TRUST_PROXY_HOPS`); runs the rest of the request — including error and not-found handlers — inside the `RequestContext` |
| 2 | `loggerMiddleware()` | Logs method/path/client IP in and status/duration out (`requestId`/`actor` come from the logger mixin) |
| 3 | `secureHeaders()` | `X-Content-Type-Options`, `X-Frame-Options`, HSTS, …; a header the handler set itself stays (`DownloadResponse`: a frontend of another origin may show the image) |
| 4 | `corsMiddleware(CORS_ORIGINS)` | Mounted only when `CORS_ORIGINS` is non-empty; allowlist with credentials; unlisted origins get no `Access-Control-Allow-Origin` |
| 5 | `bodySizeLimits(HTTP_BODY_LIMIT_BYTES, …, BODY_LIMITS)` | 413 `ERR_PAYLOAD_TOO_LARGE` by `Content-Length`, or while reading when no length is declared. A route of `BODY_LIMITS` has its own limit (R102) |
| 6 | `rateLimit({ keyPrefix: 'global' })` · `rejectionLimit({ keyPrefix: 'inbound-rejected' })` | Fixed window per trusted client IP via Redis `increment`; `RateLimit-*` headers; 429 + `Retry-After`; fails open; health probes skipped. The self-authenticated prefixes (`selfAuthenticatedPaths`: webhooks — vendors send bursts of retries from few IPs — and gateways with their own quota) skip the global limit: there `rejectionLimit()` counts only refused attempts (401 / 403) per IP, so key or signature guessing still gets 429 before the credential lookup |
| 7 | Routes | `<API_BASE_PATH>/health` (unversioned, public) |
| 7b | `webhookAuth(vendor)` per `WEBHOOK_VENDORS` entry, then `requireVerifiedWebhook()` | `<API_BASE_PATH>/webhooks/*`, outside `/v1`: each vendor's verifier on `/webhooks/<vendor>/*`, then a fail-closed guard (401 `ERR_WEBHOOK_SIGNATURE_INVALID` for anything no verifier accepted); actor `webhook:<vendor>` |
| 8 | The `guard` of each `INBOUND_CHANNELS` entry | On `<API_BASE_PATH>/v1<prefix>/*`: refuses a caller that does not prove itself, sets the actor `<channel>:<caller>` |
| 8b | `partnerAuth({ basePath: '<API_BASE_PATH>/v1/partner', lookup })`, the guard of `partnerChannel()` | Partner gateway: request signed per spec v1 (headers, timestamp window, API key → active credential, IP whitelist, `allowed_routes`, signature over the raw body read once, nonce, per-partner rate limit); actor `partner:<code>`; one audit log line per request. Lookup injected from the `partner-credentials` module | <!-- partner -->
| 9 | `authenticate({ basePath: '<API_BASE_PATH>/v1', publicRoutes, channels })` | **Default-deny**: every versioned route needs `Authorization: Bearer <access token>` except `PUBLIC_ROUTES`; sets actor `user:<id>` (roles and permissions are never in the token). Then `permissionContext({ lookup, endpoints })`: the user's effective permissions, resolved once per request and only when a route checks one, and the endpoints each permission opens (from the OpenAPI document, built once per app, D47). Unversioned routes (health, docs, `/`) are public by design (asserted by `test/default-deny.e2e.test.ts`). Routes of an inbound channel pass only once its guard verified the caller (fail-closed) |
| 10 | Routes | The versioned router `<API_BASE_PATH>/v1` holding the domain modules (`v1.route('/users', …)`; `validate()` and `requirePermission()` / `allowAnyUser()` per route, controllers return `ApiResponse`). The version is code, not env: a new version is a new router with guards of its own (§1) |
| — | `mountApiDocs()` | `<API_BASE_PATH>/docs` (Scalar UI) + `/docs/openapi.json`, mounted after every route so the document sees them all; not mounted when `API_DOCS_ENABLED` is false (production default). The document is the one `createApp()` builds on first use — also with the docs off, for the endpoints per permission |
| 11 | `app.onError(globalErrorHandler)` · `app.notFound(notFoundHandler)` | Standard error envelope; `ApiError` status, `HTTPException` mapping, internal 500 details never exposed |

CORS runs before the body limit and rate limit so that 413/429 responses still carry CORS headers (browser code can read them). Preflight `OPTIONS` is answered by CORS and never counts against the rate limit.

Client IP: `X-Forwarded-For` is only honoured with `TRUST_PROXY_HOPS = n > 0` (n-th entry from the right — the last one written by our own proxies). With `0` the socket address is used, so a forged header cannot dodge the rate limit.

### Stricter limits per route

Sensitive endpoints (login, refresh, OTP, password reset) add their own `rateLimit()` in the module's routes file. It counts separately from the global limit (own `keyPrefix`) and both apply:

```typescript
import { rateLimit, validate } from '../../core/middlewares';

authRoutes.post(
  '/login',
  rateLimit({ windowSeconds: 15 * 60, max: 10, keyPrefix: 'auth-login' }),
  validate({ body: loginSchema }),
  authController.login,
);
```

Use a distinct, kebab-case `keyPrefix` per limit. Exempt paths with `skip: isUnderPath(prefix)` (segment-boundary match — never `startsWith`). The limit fails open when Redis is down, so it is a throttle, not the only defence (combine with account lockout / audit logs where it matters).