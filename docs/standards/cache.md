# Redis Cache Infrastructure & Fail-Open Pattern — Implementation Guide

Read this file when: caching service results, defining cache keys or TTLs, rate limiting, claiming nonces/locks, or configuring Redis.

---

## 1. Directory Structure (`src/core/cache/`)

```
src/core/cache/
├── cache-keys.ts    # Single Source of Truth (SSOT) for key builders, prefixes, and TTLs
├── cache.service.ts # Public API: getOrSet, get, set, del, setIfAbsent, increment, isReady
├── redis.client.ts  # SafeRedis client singleton (resilience options, blocked commands)
└── index.ts         # Barrel export (CacheService, cacheService, CACHE_KEYS, CACHE_TTL, …)
```

---

## 2. Core Operational Rules

1. **Always use `CacheService`, never `redisClient` directly.** `CacheService` owns serialization, the readiness check and fail-open error handling. Only `src/index.ts` touches `redisClient` (connect on startup, `closeRedisClient()` on shutdown — `quit()` alone is rejected while Redis is down). Enforced: ESLint (`redis.client`/`ioredis` imports in modules and integrations) and dependency-cruiser `redis-client-only-in-cache` (anywhere outside `src/core/cache/`).
2. **SSOT key generation (`cache-keys.ts`).** Never hardcode keys like `'user:123'`; add a builder to `CACHE_KEYS` and a TTL to `CACHE_TTL`:
   ```typescript
   export const CACHE_KEYS = {
     userDetail: (id: string): string => `${CACHE_PREFIX.USER}detail:${id}`,
   } as const;
   ```
   An optional feature or a project keeps its keys in a file of its own instead of editing `cache-keys.ts`: `defineCachePrefix('parcel')` returns `parcel:` and throws for a prefix that exists (D103), so two owners never share one.

   Do not add the project/environment prefix yourself — the client adds it (§4).
3. **An entry answers whoever asks for its key.** For rows that belong to somebody (R98) a hit never reaches the repository, so its row scope is not applied: put the owner into the key (`project:detail:<ownerId>:<id>`) and drop that key on a write — after a row is handed over, the key of its former owner. `userDetail(id)` is no pattern for them: users have no owner, their route checks the caller.
4. **Fail-open guarantee.** When Redis is down, slow (> `REDIS_COMMAND_TIMEOUT_MS`), not yet ready, or returns a corrupt entry, every `CacheService` method behaves as if the cache were empty and logs a `warn`. A request **never fails because of Redis** — what is lost while it is away is listed in §6.
5. **Inject, don't import, in services.** Take `cache: CacheService = cacheService` as a constructor default so unit tests pass `new CacheService(fakeClient)` (see `cache.service.test.ts`) instead of mocking modules.

---

## 3. `CacheService` API

| Method | Redis | When Redis is unavailable |
|---|---|---|
| `getOrSet(key, ttl, fetcher, { negativeTtl })` | `GET`, then `SET … EX` | runs `fetcher`, returns its result |
| `get(key)` / `set(key, value, ttl)` / `del(key)` | `GET` / `SET … EX` / `DEL` | `null` / no-op / no-op |
| `setIfAbsent(key, value, ttl)` | `SET … EX … NX` | `true` (claim granted) + `warn` |
| `increment(key, windowSeconds)` | Lua `INCR` + expire-if-no-TTL | `null` (caller must allow) + `warn` |
| `isReady()` | client `status === 'ready'` | `false` |

- **`getOrSet`**: a fetcher error propagates and **nothing is cached** (e.g. `NotFoundError`). `undefined` is never cached; `null` is cached only when `negativeTtl` is given, stored as the sentinel `{"__nil":1}` and served back as `null`. Use `negativeTtl` (short, e.g. 30–60 s) for lookups keyed by **untrusted input** (API keys, tokens, slugs) so repeated misses cannot hammer the database.
- **`setIfAbsent`**: `true` only for the first caller while the key lives — nonces, idempotency keys, simple locks. It fails open (`true`), so never rely on it as the _only_ replay defence for money-moving operations.
- **Partner gateway trade-off** (`partnerAuth()`): the nonce claim (`PARTNER_CACHE_KEYS.nonce`, kept 2 × `PARTNER_HMAC_TOLERANCE_MS`) and the per-partner limit (`rateLimit('partner', code)`, 60 s window) fail open — with Redis down a signed request can be replayed inside the timestamp window and rate limits do not hold (each logged as `warn`), but partners are never locked out by a cache outage. The credential lookup (`PARTNER_CACHE_KEYS.credential(apiKeyHash)`, `PARTNER_CACHE_TTL.CREDENTIAL`, misses `CREDENTIAL_MISS`; `src/core/partner/partner-cache.ts`) falls back to the database; the `partner-credentials` service drops the entry on every change. Operations that must never run twice also need an idempotency key in the domain. <!-- partner -->
- **RBAC permissions** (`RbacService`, `src/modules/rbac/`): a user's effective permissions are cached under `CACHE_KEYS.userPermissions(userId)` for `RBAC_PERMISSION_CACHE_TTL_SECONDS` (default 60), cut to the first per-user grant that expires sooner. Every change that alters what users hold drops the entries of every affected user **after** its transaction commits, so a concurrent read cannot cache the old state again: a role given or revoked, a grant given, changed (expiry, note) or revoked — that user; a permission mapped to or removed from a role, or the role deleted or restored — every holder of the role; a menu permission deleted or restored — every user holding it through a role or a grant (`RbacService.forget`). A super admin is cached as a flag, never as a list, so permissions added by a later sync count at once. With Redis down every check reads the database; a drop missed while Redis was away lets a change lag by at most the TTL.
- The self-authenticated prefixes (webhooks, signed gateways) are not under the global per-IP limit; `rejectionLimit()` counts only their refused attempts (401 / 403) per IP under `rate-limit:inbound-rejected:<ip>`, also fail-open.
- **`increment`**: fixed-window counter returning `{ count, ttlSeconds }`; the window starts at the first hit and later hits never extend it; a key without TTL gets one. The Lua script avoids `EXPIRE … NX` so it runs on any Redis ≥ 2.6. `ttlSeconds` feeds `Retry-After` / `RateLimit-Reset`.
- Values are JSON: a cached `Temporal.Instant` / `PlainDate` (or `Date`) comes back as a string. Pass `getOrSet(key, ttl, fetcher, { revive })` to rebuild the value on a hit (e.g. a Zod schema with `instantField`, as `UsersService.getUserById` does) so a hit has the same types — and the same millisecond wire form — as a miss; a reviver that throws makes the hit a miss.
- Never cache secrets: cache a projection without them (`getUserById` caches the user without `passwordHash`).

---

## 4. Client Resilience (`redis.client.ts`, `REDIS_*` in `src/config/redis.config.ts`)

| Concern | Behaviour |
|---|---|
| Reconnect | Never gives up: `retryStrategy` backs off 500 ms × attempt, capped at 30 s |
| Slow Redis | `commandTimeout = REDIS_COMMAND_TIMEOUT_MS` (default 1000) — the command fails, the cache fails open |
| Disconnected | `enableOfflineQueue: false`, `maxRetriesPerRequest: 0` — commands fail immediately instead of queueing |
| Key prefix | Always on: `REDIS_KEY_PREFIX` or, when empty, `<APP_NAME>:<NODE_ENV>` (+ `:`), applied by ioredis |
| Dangerous commands | `FLUSHALL`, `FLUSHDB`, `KEYS` are rejected by `SafeRedis.sendCommand` (methods, `call()`, pipelines) |
| Startup | `lazyConnect`; `src/index.ts` connects and only warns when Redis is down — the app starts degraded |

Use `SCAN` with a pattern or TTL expiry instead of `KEYS`; never wipe a database from application code.

Latency budget: while Redis is slow, each command costs at most `REDIS_COMMAND_TIMEOUT_MS`; a `getOrSet` miss runs two (read, then write), so it adds up to 2 × the timeout before the request continues (measured on a real Redis: ~1.45 s with a 1 s timeout).

---

## 5. Usage Example (Cache-Aside Pattern)

```typescript
import { CacheService, cacheService, CACHE_KEYS, CACHE_TTL } from '../../core/cache';

export class UsersService {
  constructor(
    private readonly repo: UsersRepository = usersRepository,
    private readonly cache: CacheService = cacheService,
  ) {}

  async getUserById(id: string): Promise<User> {
    return this.cache.getOrSet(CACHE_KEYS.userDetail(id), CACHE_TTL.USER_DETAIL, async () => {
      const user = await this.repo.findById(id);
      if (!user) {
        throw new NotFoundError(userNotFoundMessage(id)); // propagates, not cached
      }
      return user;
    });
  }
}
```

Invalidate on writes with `await afterCommit(() => this.cache.del(CACHE_KEYS.userDetail(id)))` (`src/database/transaction-host.ts`, D63, R88): the drop waits for the outermost commit — at once without a transaction, never after a rollback. A drop inside an open transaction lets a concurrent read cache the old row again until the TTL; ESLint (`CACHE_DROP_RULES`) refuses `cache.del` outside `afterCommit` in modules.

---

## 6. With and Without Redis

Redis is **recommended, not required**: PostgreSQL is the only service the API needs to start. With Redis running, the features below are on; without it (not installed, down or slow) the API keeps serving, `GET <API_BASE_PATH>/health` reports `DEGRADED` (readiness stays 200) and each skipped protection logs a `warn`. Run Redis wherever these protections matter — in production, always.

| Feature | With Redis | Without Redis |
|---|---|---|
| Cache (`getOrSet`, e.g. user detail, partner lookup) | served from Redis | every read goes to the database |
| Global rate limit per IP (`RATE_LIMIT_*`) | enforced, `429` + `Retry-After` | not enforced |
| Login lock per (email, client IP) (`AUTH_LOGIN_MAX_ATTEMPTS`, `AUTH_LOGIN_LOCK_SECONDS`) | enforced, `429 ERR_AUTH_LOGIN_LOCKED` | not enforced — only the argon2id cost of each attempt slows guessing |
| Refused attempts on webhook / signed prefixes (`rejectionLimit()`) | counted per IP | not counted |
| Partner nonce (replay protection) | a reused nonce is refused | a signed request can be replayed inside `PARTNER_HMAC_TOLERANCE_MS` | <!-- partner -->
| Per-partner rate limit (`rate_limit_rpm`) | enforced | not enforced | <!-- partner -->

What never depends on Redis: authentication itself (JWT, refresh-token rotation and reuse detection live in PostgreSQL — [auth-and-inbound.md](auth-and-inbound.md)), the audit trail, transactions and webhook idempotency (`webhook_events`).
