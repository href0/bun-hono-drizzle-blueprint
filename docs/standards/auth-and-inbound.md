# Authentication, Authorization & Inbound Channels

Read this file when: adding a route (who may call it?), a permission check, a public route, an endpoint of an inbound channel or a vendor webhook. Frontend-facing guide: [docs/auth-guide.md](../auth-guide.md).
<!-- partner:start -->

Partner-facing guide: [docs/partner-integration-guide.md](../partner-integration-guide.md). The partner gateway (§3, §4) is optional: `bun run setup --no-partner` removes it ([project-setup.md](project-setup.md)).
<!-- partner:end -->

---

## 1. Inbound channels

| Caller | Files | Mounted under | Authenticated by | Helpers allowed | Actor |
|---|---|---|---|---|---|
| Users (FE, mobile) | `<module>.<role>.ts` | `<API_BASE_PATH>/v1/<module>` | `authenticate()` — JWT Bearer | `requirePermission`, `requireSelfOrPermission`, `allowAnyUser`, `currentUser` | `user:<id>` |
| Partner systems | `<module>.partner.<role>.ts` | `<API_BASE_PATH>/v1/partner/...` | `partnerAuth()` — signing v1 | `currentPartner`, `requirePartner` | `partner:<code>` | <!-- partner -->
| Vendor webhooks | `<module>.webhook.<role>.ts` | `<API_BASE_PATH>/webhooks/<vendor>` (outside `/v1`) | `webhookAuth()` — the vendor's verifier | `currentWebhook` | `webhook:<vendor>` |

Outside a request (jobs, seeders) the actor is `system`. A webhook contract is the vendor's: each vendor gets its own verifier, never a shared one loosened for it.
<!-- partner:start -->
The partner contract is ours (signing v1); a webhook contract is the vendor's — loosening `partnerAuth()` for one vendor would weaken every partner (D23).
<!-- partner:end -->

**A channel of your own** under `/v1` (devices, kiosks, …; D103): an `InboundChannel` (`src/core/security/inbound-channel.ts`) — its prefix, the guard that verifies the caller and calls `setActor('<channel>:<caller>')`, `isVerified()` for the current request, the headers it reads and the errors it sends — added to `INBOUND_CHANNELS` in `src/app.ts`. Its routes are closed until the guard verified the caller, and an access token never opens them. **The guard also limits the callers it accepts**, each by a quota of its own (`cacheService.increment()` on `CACHE_KEYS.rateLimit('<channel>', <caller>)`, then `TooManyRequestsError`; [review-only]): the prefix is outside the global per-IP limit, which counts only refused attempts there (D29), so without it a verified caller has no limit at all. Example (without a quota): `test/helpers/sample-project.ts`.

Its files carry the channel in their name (`kiosks.device.routes.ts`), and three fixed lists have to know that name first: in `test/structure.test.ts` `CHANNELS` (else the file name is refused) and the `channels` of the test *channel routers only under their prefix*, with the channel's prefix (R44: when this one is forgotten nothing fails, and nobody checks where its routers are mounted); in `eslint.config.mjs` `CHANNEL_CALLERS` with `CHANNEL_HELPERS` (which helpers it may use). Do not avoid them with a name without the channel: ESLint then takes the file for one of users with access tokens and allows `currentUser()` and `requirePermission()` in it (R43).

Enforced: ESLint `local/inbound-channel` (the helpers per channel, read from the file name; `bodyKeys: 'verbatim'` only in `*.webhook.*` files) and `test/structure.test.ts` (each channel's routers only under its prefix and nothing else there, e.g. `*.webhook.routes.ts` only under `/webhooks`). File naming: [naming.md](naming.md).

## 2. Users: default-deny JWT

Every route under `<API_BASE_PATH>/v1` needs `Authorization: Bearer <access token>`: `authenticate()` is mounted once in `createApp()`, so a new route is protected without doing anything. The only exceptions are the short `PUBLIC_ROUTES` list in `src/app.ts` (D105): login, refresh, logout, register (`AUTH_PUBLIC_ROUTES` of the `auth` module), plus what the project adds. Health, docs and `/` are outside `/v1` and public by design.

| Need | How |
|---|---|
| Route for users holding a permission | `requirePermission(ORDER_PERMISSIONS.read)` — the key from the module's constant, never a string, so a typo is a compile error — after `describeEndpoint()`, before `validate()` → 403 `ERR_PERMISSION_FORBIDDEN` (documented in OpenAPI automatically, `x-allowed-callers: permission:<key>`). The key comes from the module's `<module>.permissions.ts` (registry `src/permissions.ts`, D47–D49); a role or a per-user grant gives it, a super admin holds every permission. Permissions are never in the token: `permissionContext()` (mounted after `authenticate()`) resolves them once per request through the RBAC module's cache, so a revocation applies to the next request (D53) |
| A user's own resource (`/users/:id`) | `requireSelfOrPermission('id', USER_PERMISSIONS.read)` — the owner or a holder of the permission; otherwise the same 403 whether the resource exists or not |
| Rows that belong to a user (own projects, own orders) | The permission of the route says what the caller may do, the row scope of the repository says to which rows: another user's row is a 404 ([database.md](database.md) §6, R98) |
| A route for every signed-in user (own session, profile, password) | `allowAnyUser()` — no permission checked, but stated (`x-allowed-callers: any-user`) |
| Who is calling (controller) | `currentUser()` → `{ id }` (roles and permissions are never in the token or the context user, D53 / D58); services take the id as an argument or read `getActor()` (`user:<id>`, used for audit columns) |
| Managing roles and permissions | The RBAC admin API (module `rbac`): `/roles` (CRUD, `/roles/:id/permissions[/:childId]` maps permissions; `super_admin` is fixed, system roles are not deleted, a role key never changes) and `/permissions` (every permission with the endpoints it opens — read from the routes, D47; menu permissions `menu.…` are created and changed here, API permissions only by the registry in code, 409). **Checklists** (D72, D73): `GET /permissions/options` lists every permission that counts by group and `GET /roles/options` every live role by key, not paginated, each with `grantable` (the caller holds it — for a role, every permission it gives; `super_admin` only for a super admin); `PUT` of the collection itself (`/roles/:id/permissions` `{ permission_ids }`) replaces the whole set — a permission left out is removed, `[]` removes all, a body without the list is a 400 — writing only the difference in one transaction and answering `{ added, removed, unchanged }`; the per-item routes stay. **No escalation** (D69, D74): whoever maps or unmaps a permission, or restores a role, must hold those permissions themselves, or be a super admin — otherwise 403 `ERR_PERMISSION_ESCALATION_FORBIDDEN` with one `details` entry per missing key (`field` = the key; `requireActorHolds`, `src/modules/rbac/rbac-grant-guard.util.ts`); a permission that no longer counts (retired, deleted) is taken away without it, and a menu permission opens no endpoint, so restoring one needs no such check. Every change drops the cached permissions of the users it touches after the commit (R88) |
| What a user holds | `/users/:id/roles[/:childId]` (`user-roles.*`) and `/users/:id/permissions[/:childId]` (`user-permissions.*`; `PUT` with `expires_at`, `note` grants or replaces both). `PUT /users/:id/roles` `{ role_ids }` replaces the whole set like the role checklist (D72); `PUT /users/:id/permissions` `{ grants: [{ permission_id, expires_at, note }] }` does the same for grants — `expires_at` / `note` absent = none, so the frontend sends back the current ones to keep them; a kept grant with another expiry or note is `updated`, an expired grant sent back as it is stays unchanged (expiries compare to the millisecond, the precision of the wire). Both give and revoke, so each has a permission of its own, `user-roles.update` / `user-permissions.update` — not `create` + `delete`: the allowed callers of a route are alternatives ([openapi.md](openapi.md)), two guards would document "either" (D75). Giving or revoking a role needs every permission it carries, granting or revoking needs the permission (same `ERR_PERMISSION_ESCALATION_FORBIDDEN`, D74); `super_admin` is given and taken only by a super admin, never from oneself (403 `ERR_SELF_LOCKOUT_FORBIDDEN`) and never from the last live, active holder (409 — the holders are locked, so concurrent revocations cannot both pass). The frontend reads `GET /me/permissions` (`allowAnyUser()`: `super_admin` + every key the user holds; a super admin gets every key that counts) |
| Changing another user's account | Email, name, password reset, active flag, delete and restore of **another** user need every permission that user holds — a super admin's account only by a super admin (`requireMayManageUser`, `src/core/security/account-access.ts`, 403 `ERR_PERMISSION_ESCALATION_FORBIDDEN`), so resetting a stronger user's password is no way round RBAC; the last live, active super admin is never deleted or deactivated (409; one rule with revoking the role: `src/database/rbac/super-admins.ts`). It reads the target's permissions through the lookup `permissionContext()` hands every request (`permissionsOf`), so a module never imports the RBAC module |
| A new public route | Add `{ method, path }` to `PUBLIC_ROUTES` in `src/app.ts` (reviewed), the path relative to `/v1` — never a per-route "skip auth". An entry that also matches a guarded route (`/items/:id` over `/items/export`) fails R89 |
| Contract tests | `authorize(createTestApp(), grant, userId?)` from `test/helpers/authorized-app.ts` (`grant`: `'super_admin'` or a list of permission keys; the lookup is a fake, the real one is proven by `test/integration/rbac.int.ts`); a router on a bare `Hono` gets `signedIn(grant)` (`test/helpers/signed-in.ts`) |
| First admin | `bun run seed:admin --email <email>` (in a terminal the password is asked masked, twice; piped, from stdin); last-resort recovery `--promote` |
| Change password | Own: `POST /auth/change-password`; admin: `PUT /users/:id/password`. Both set `users.password_changed_at` → refresh refuses token families started before it |
| Expired refresh tokens | `bun run auth:purge-tokens [--days 7]`, scheduled daily (no terminal: no question); run by hand in a terminal it shows how many would go and asks first (default No) |

- Login returns a JWT HS256 access token (TTL `ACCESS_TOKEN_TTL_SECONDS`, default 15 min) in the body; the refresh token is **opaque**, only in the `refresh_token` cookie (`HttpOnly; Secure; SameSite=Strict; Path=<base>/v1/auth`), stored as a SHA-256 hash in `auth_refresh_tokens` (D1–D3).
- Every refresh rotates the token; reusing an old one revokes its whole family (theft detection, 401 `ERR_AUTH_REFRESH_REUSED`).
- **Access token claims** (D2): `sub` (user id), `jti` (UUID v7), `iat`, `exp`, `iss` = `JWT_ISSUER`, `aud` = `JWT_AUDIENCE` — no role or permission (D53); a `role` claim of an older token is ignored; verified with `alg` pinned to HS256 (`src/core/security/jwt.ts`).
- **Refresh, step by step** (`auth.service.ts`, one transaction): read the cookie (missing → 401 `ERR_AUTH_REFRESH_INVALID`) → find its row by `sha256(token)` `FOR UPDATE` (unknown → invalid, cookie cleared) → a revoked row that has a `replaced_by_id` is **reuse**: revoke every live token of the family, log `warn`, 401 `ERR_AUTH_REFRESH_REUSED`; revoked without a replacement (logout, logout-all, password change) or expired → invalid → the user must still be active and the family must have started after `password_changed_at` (otherwise the family is revoked) → insert the new token in the same family with `expires_at = min(now + REFRESH_TOKEN_TTL_SECONDS, family_started_at + REFRESH_TOKEN_ABSOLUTE_TTL_SECONDS)`, mark the old one revoked and `replaced_by_id` = the new one → new access token + new cookie.
- Cookie endpoints (`/auth/login`, `/auth/refresh`, `/auth/logout`) use `csrfProtection()` (`Origin` ∈ `CORS_ORIGINS`, `Sec-Fetch-Site`); why, and the effect of domains / subdomains: [auth-guide.md](../auth-guide.md) §7.
- Login attempts are limited per (email, IP) (`AUTH_LOGIN_MAX_ATTEMPTS`, Redis counter) → 429 `ERR_AUTH_LOGIN_LOCKED`. The counter fails open: without Redis the lock is off and only the argon2id cost slows guessing ([cache.md](cache.md) §6) — run Redis in production.
- Access tokens are not re-checked against the database: deactivation and password changes take full effect when the token expires (≤ `ACCESS_TOKEN_TTL_SECONDS`); the next refresh already refuses. Role and permission changes apply to the next request, since permissions are resolved per request (§2).
- Passwords are hashed and verified only with `hashPassword` / `verifyPassword` (`src/core/security/password.ts`, argon2id with Bun's defaults; a cheap cost only when `NODE_ENV=test`, so never run a server with `NODE_ENV=test`). The login dummy hash uses the same helper, so an unknown email costs as long as a wrong password (R75).
- Request emails use `emailField` (trimmed, lower-cased; stored and searched lower-case); new passwords `newPasswordField`. An admin cannot delete, deactivate or demote their own account (403 `ERR_SELF_LOCKOUT_FORBIDDEN`).
- Security logs never contain plaintext emails (hashed): `Login failed` (`reason`), `Login locked`, `Login succeeded`, `Logged out of every session`, `Password changed`, `Refresh token reused`, `Refresh refused`.

Enforced: `test/default-deny.e2e.test.ts` (every route of `createApp()` → 401 without a token unless public), `test/openapi.e2e.test.ts` (protected operations carry `bearerAuth` + 401, public ones nothing) and `test/route-permissions.e2e.test.ts` (R89: every `/v1` operation is in exactly one category — permission guard, `allowAnyUser()`, `PUBLIC_ROUTES` or a channel — a route with no guard fails naming its method and path; a token without the permission gets 403 before validation; the routes and the registry name the same permissions, so a permission no route checks is removed from its `<module>.permissions.ts`).

<!-- partner:start -->
## 3. Partners: signed requests (spec v1)

The gateway is `src/core/partner` (D104), listed in `INBOUND_CHANNELS` as `partnerChannel()`: `partnerAuth()` is mounted on `<API_BASE_PATH>/v1/partner/*` before `authenticate()`. Checks in order, each with its refusal:

1. All four headers (`x-partner-key`, `x-partner-timestamp`, `x-partner-nonce`, `x-partner-signature`) → 401 `ERR_PARTNER_HEADERS_MISSING`
2. Timestamp within `PARTNER_HMAC_TOLERANCE_MS` → 401 `ERR_PARTNER_REPLAY_REJECTED`
3. API key known and active (lookup by SHA-256 hash, cached — misses too) → 401 `ERR_PARTNER_INVALID_KEY`
4. IP whitelist (IPv4 / IPv6 / CIDR; empty = any) → 403 `ERR_PARTNER_IP_FORBIDDEN`
5. `allowed_routes` (relative to `/partner`; without `/*` exact, `/x/*` = x and below) → 403 `ERR_PARTNER_ROUTE_FORBIDDEN`
6. HMAC-SHA256 signature over `v1\n<timestamp>\n<nonce>\n<METHOD>\n<path>\n<canonical query>\n<sha256(raw body)>`, constant-time → 401 `ERR_PARTNER_SIGNATURE_INVALID`
7. Nonce not used yet (Redis `SET NX`) → 401 `ERR_PARTNER_REPLAY_REJECTED`
8. Per-partner `rate_limit_rpm` (Redis `increment`) → 429

- `authenticate()` lets a partner route through only after `partnerAuth()` verified the partner; otherwise it needs a bearer token (fail-closed). A partner route answers 401 `ERR_PARTNER_HEADERS_MISSING` without partner headers even with a bearer token (`test/default-deny.e2e.test.ts`).
- Nonce and rate limit are **fail-open**: with Redis down, a replay inside the timestamp window and excess rate are not stopped (logged `warn`) — the gateway stays available. Hence partner writes must be idempotent (§4).
- Handlers read `currentPartner()` (`{ code }`, actor `partner:<code>`) and can still read the body (`validate()`). One audit log line `audit: partner` per request (allowed / rejected + reason), never the key, nonce or signature.
- The credential lookup (`findForGateway`, cached by API key hash) is injected from the `partner-credentials` module in `src/app.ts`; every change to a credential drops its cache entry.
- Credentials (`/api/v1/partner-credentials`, admin only): the API key (`pk_…`) is stored as a SHA-256 hash + display prefix; the HMAC secret is encrypted with AES-256-GCM under the keyring `PARTNER_SECRET_KEYS` / `PARTNER_SECRET_ACTIVE_KEY_ID` (old keys still decrypt — rotation without downtime); both are shown once (create / rotate). `partner_code` is permanent (a `PERMANENT_UNIQUE_INDEXES` entry: the actor `partner:<code>` must never be reused).
- Partner and webhook prefixes are outside the global per-IP rate limit; per IP only their refused attempts (401 / 403) count (`rejectionLimit()`, D29).
- Signing spec, samples in TypeScript / Python / curl, test vectors, errors, rotation: [partner-integration-guide.md](../partner-integration-guide.md), guarded by `test/partner-guide.test.ts`. Manual test: `bun run partner:sign`.

## 4. Partner endpoints

- Generate them from the scaffold variant `.agents/skills/scaffold-module/references/partner.md` (`<module>.partner.routes.ts`), mount under `/api/v1/partner/...`, then add the route pattern to the credential's `allowed_routes`.
- An endpoint for one partner only adds `requirePartner('<code>')` after `describeEndpoint()` (403 `ERR_PARTNER_ROUTE_FORBIDDEN`, documented) — on top of `allowed_routes`, so an admin's mistake cannot open it to another partner (D27).
- **Idempotent writes**: the partner sends its own reference; `(partner_code, partner_reference)` is unique (`activeUniqueIndex`) and a retry is a 409. The partner code always comes from `currentPartner()`, never from the body; reads are scoped to the calling partner. `[review-only]` for hand-written modules (the template carries it).
<!-- partner:end -->

## 5. Vendor webhooks

A vendor that **calls us** (payment status, delivery receipts, incoming messages) owns the contract: payload, signature scheme, retries. Template: `.agents/skills/scaffold-module/references/webhook.md`; example: `src/integrations/demo-pay/` + `src/modules/payment-notifications/` (removed by `bun run setup` unless `--keep-examples`).

| Piece | Where |
|---|---|
| Verifier (`WebhookVendor`: `vendor`, `signatureHeader`, `verify()`) — exactly the vendor's documented scheme, constant-time comparison, bad input → `false` | `src/integrations/<vendor>/<vendor>.webhook.ts` |
| Payload schema (the vendor's casing, `.loose()` so `webhook_events.payload` keeps the whole event) | `src/integrations/<vendor>/<vendor>.webhook.dto.ts`, exported from `index.ts` |
| Secret (`<VENDOR>_WEBHOOK_SECRET`; empty = disabled, every call 401) | `src/config/<vendor>.config.ts` |
| Registration: `WEBHOOK_VENDORS` + `webhooks.route('/<vendor>', …)` | `src/app.ts` only (dependency-cruiser `webhook-verifier-only-in-app`) |
| Receiver: `<module>.webhook.routes.ts` / `.webhook.controller.ts`, `validate({ body, bodyKeys: 'verbatim' })`, `currentWebhook()` | the **domain** module (D26) |
| Idempotency: `appendIfNew` into `webhook_events` (`ON CONFLICT (vendor, event_id) DO NOTHING`) + processing in one `@Transactional()` | the module's repository and service |

- `<API_BASE_PATH>/webhooks/*` is **fail-closed**: `webhookAuth(vendor)` per vendor, then `requireVerifiedWebhook()` for the whole prefix — a request no verifier accepted answers 401 `ERR_WEBHOOK_SIGNATURE_INVALID`, never 200. `test/default-deny.e2e.test.ts` checks every webhook route of a registered vendor.
- Answer 200 for every verified, valid event, also a retry (`duplicate: true`), so the vendor stops resending; a 4xx / 5xx makes it retry.
- Keep processing short; long work needs a job queue (backlog).
- Tests: the verifier with independent HMAC vectors, the receiver behind a stand-in for `webhookAuth()`, and signed requests through `createApp()`.
