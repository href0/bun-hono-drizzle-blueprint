# Enterprise Structured Logging — Implementation Guide

Read this file when: writing logs in services, configuring log redaction, or tracing requests with correlation IDs.

---

## 1. Centralized Pino Logger (`src/core/logger/logger.ts`)

`console.*` is rejected by ESLint `no-console` in `src/` (scripts and tests may print). Use the `logger` singleton.

Logging uses [Pino](https://github.com/pinojs/pino). Source of truth: `src/core/logger/logger.ts` — options are built by the pure `buildLoggerOptions(appConfig, hostTimeZone)` so every environment branch is unit-tested, then `export const logger = pino(buildLoggerOptions(appConfig, hostTimeZone))`.

| Option | Value |
|---|---|
| `level` | `LOG_LEVEL` (default `info`; tests usually run with `LOG_LEVEL=fatal`) |
| `base` | `{ app: APP_NAME, env: NODE_ENV }` on every line |
| `mixin` | `requestContextMixin` → `requestId` and `actor` from the `RequestContext` (§2) |
| `redact` | `password`, `passwordHash`, `token`, `accessToken`, `refreshToken`, `apiKey`, `secret` (each also as `*.<name>`), `authorization`, `cookie`, `req.headers.authorization`, `req.headers.cookie`, `nik`, `creditCard` → `[REDACTED]` |
| `serializers` | `err` and `error` → `serializeError`: errors without query values (§1.1) |
| `hooks` | `logMethod`: a call without a message gets the safe message of its error (§1.1) |
| `timestamp` | Development: the host machine's wall clock with its offset, e.g. `[2026-10-05 11:30:22.877 +07:00]` — follows the developer's zone wherever they are (`hostTimeZone`, read before the process switches to UTC). Elsewhere: ISO 8601 UTC, `"time":"2026-10-05T04:30:23.989Z"` — readable raw on a server and parsed natively by log pipelines, which display it in each viewer's zone |
| `transport` | `pino-pretty` (single line) only when `NODE_ENV=development`; JSON lines elsewhere |

Adding a sensitive field: extend `redact.paths` in `buildLoggerOptions()` (top level and `*.<field>`) and add a case to `logger.test.ts`.

Vendor response bodies are not covered by these paths (vendors name fields freely, at any depth): `HttpClientService` logs them as `vendorBody` through `summarizeVendorBody()` — case-insensitive key matching (`access_token`, `X-Api-Key`, `client_secret`, …) at any depth, at most 2048 characters — and never logs request headers, bodies or query strings. See [integrations.md](integrations.md) §2.

### 1.1 Errors never carry query values (D86)

A failed query holds its parameters in the error text (`params: …`, also in the stack), and PostgreSQL quotes values in `detail`, `where` and some messages. `redact` works on keys and cannot reach a text, so the logger cleans every error under `err` / `error` first (`src/core/logger/error-serializer.ts`), causes and nested errors included:

| Logged | Never logged |
|---|---|
| The SQL text with `$1`, the stack frames | The parameters |
| `postgres`: SQLSTATE (`code`), `severity`, schema, table, column, data type and constraint names | `detail`, `where`, `hint` and the other fields |
| The PostgreSQL message of classes that name only objects or states (`23` constraint, `40` deadlock, `42` syntax, …) | The message of any other class (`22P02 invalid input syntax … "<value>"`) and text raised by a database function: `message withheld` with the SQLSTATE |

- Pass the error itself: `logger.error({ err: error }, 'Sync failed')`.
- Only the text is wanted: `safeErrorMessage(error)` from `src/core/logger`, never `error.message`, wherever the error may come from the database [review-only: a linter cannot tell where an error comes from].
- A script has no logger: one that opens the database prints an unexpected error with `safeErrorReport()` (`scripts/lib/safe-error.ts`) and never rethrows it — Bun prints an uncaught query error with its parameters.
- The SQL text is logged as written, its first 2,000 characters: a bulk insert is hundreds of KB of placeholders. A value put into it with `sql.raw()` is not removed ([raw-queries.md](raw-queries.md)).
- Do not copy the message of a caught database error into a new error; pass it as `cause`.

---

## 2. Request Correlation & Contextual Logging

`requestContextMiddleware` (`src/core/middlewares/request-context.ts`) runs first and executes the rest of the request inside a `RequestContext` (`src/core/context/request-context.ts`, AsyncLocalStorage):

- `requestId`: the inbound `X-Request-ID` when it matches `^[A-Za-z0-9._:-]{1,128}$` (prevents log injection), otherwise a new UUID v7. Echoed in the `X-Request-ID` response header and in error envelopes (`request_id`).
- `locale`: the response language negotiated from `Accept-Language` (fallback `DEFAULT_LOCALE`); `getLocale()`.
- `clientIp`: the trusted client address — the socket address, or with `TRUST_PROXY_HOPS = n > 0` the n-th `X-Forwarded-For` entry from the right; `unknown` without a socket (tests). `getClientIp()`; logged on the `Incoming request` line and used as the rate-limit key.
- `actor`: `anonymous` until authentication sets it (`setActor('user:<id>')`, `webhook:<vendor>`, …); `system` outside a request.

The logger's `mixin` adds `requestId` and `actor` to **every** log line written during the request, in any layer. Never pass them manually and never read them from the Hono `Context`:

```typescript
// anywhere in a service, repository or integration — no Context needed
logger.info({ userId }, 'User registration successful');
// → {"requestId":"0192f1d0-…","actor":"user:42","userId":"…","msg":"User registration successful"}
```

Code that needs the values directly (audit columns, outbound propagation) uses `getRequestContext()` / `getActor()`.

---

## 3. Best Practices for Developers

1. **Structured Log Arguments**: Always pass an object as the first parameter, followed by a message:
   ```typescript
   logger.info({ userId: user.id, email: user.email }, 'User registration successful');
   ```
2. **Never Use Emojis in Production Logs**:
   - `logger.info('Processing payment...');` ✓
   - `logger.info('🚀 Processing payment...');` ✗
3. **Log Levels**:
   - `debug`: Detailed diagnostics (cache hit/miss, payload inspection).
   - `info`: Key lifecycle events (service startup, critical business actions).
   - `warn`: Recoverable anomalies (fail-open cache bypass, deprecation notices).
   - `error`: Actionable failures (unhandled exceptions, external vendor timeout).
