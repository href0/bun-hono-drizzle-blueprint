# HTTP Contract: Controllers, Validation, Envelopes, Errors & Messages

Read this file when: writing a controller, a route's validation, a DTO, an error, or a user-facing message. Route documentation: [openapi.md](openapi.md); authentication: [auth-and-inbound.md](auth-and-inbound.md).

---

## 1. Return-based controllers

A controller only (1) reads validated input (`getValidatedBody`, `getValidatedQuery`, `getValidatedParams`), (2) calls its service, (3) shapes the result with a pure transformer, and (4) **returns** `new ApiResponse(data, message, statusCode, meta)`. Every handler is a class field wrapped in `asyncHandler`; helpers live outside the class.

```typescript
export class UsersController {
  constructor(private readonly service: UsersService = usersService) {}

  create = asyncHandler(async (c) => {
    const dto = getValidatedBody<CreateUserDto>(c);
    const user = await this.service.createUser(dto);
    return new ApiResponse(toUserResponse(user), USER_MESSAGES.CREATED, 201);
  });
}
```

Rejected in `*.controller.ts` by ESLint `CONTROLLER_SYNTAX_RULES`: `c.json()` / `c.text()` / `c.body()` / `c.html()`; reading input from `c.req` (`json`, `parseBody`, `query`, `param`, `valid`, … — `c.req.header()` stays allowed); methods or fields not wrapped in `asyncHandler`.

Services never receive the Hono `Context` and never return HTTP responses: they take DTOs or primitives and read request-scoped data (request ID, actor) from `getRequestContext()` / `getActor()` (`src/core/context/request-context.ts`).

**Transformers** (`<name>.transformer.ts`: `to<Name>Response`, `to<Name>ListResponse`) are pure functions typed by the response schema (`z.infer<typeof <name>ResponseSchema>`), so sensitive columns (password hashes, internal tokens) never leave the service. `[review-only]`: that a controller passes data through a transformer is not machine-checked — a raw entity with extra columns still compiles.

An answer that is a file, not JSON, is a `new DownloadResponse(download)` (R103): `asyncHandler` streams it with its type, a safe name and the headers it needs. Never answer with `c.body()` or a `Response` of your own. It sends `inline` only for JPEG, PNG, WebP and PDF (`INLINE_TYPES`), whatever the handler asked; a source that fails on the way is logged and cuts the connection, so no client takes a part for the whole file.

## 2. Validation first

Every route that takes input binds `validate({ body, query, params })` with Zod schemas; controllers never parse raw input.

```typescript
userRoutes.post('/', describeEndpoint({ … }), validate({ body: createUserSchema }), usersController.create);
userRoutes.get('/:id', describeEndpoint({ … }), validate({ params: uuidParamSchema }), usersController.getById);
```

- **Shared schemas** (`src/core/dto/common.dto.ts`) — reuse, never redefine per module: `emailField` (trimmed, lower-cased before validation; every email), `newPasswordField` (8–1024 characters), `uuidParamSchema` (`:id`; a malformed UUID is 400, not a database error), `paginationQuerySchema` (`?page=&per_page=`, at most `MAX_PER_PAGE` = 100). A list's query: §8 (`src/core/dto/list-query.dto.ts`). Time fields: [datetime.md](datetime.md).
- Error details drop the internal prefix (`body.`, `query.`) and name the field in snake_case, so a frontend maps them straight onto form fields.
- **An id field** is `z.guid()`, never `z.uuid()` (R96, D93): PostgreSQL also stores UUIDs without an RFC 9562 version, and `z.uuid()` would make such rows unreachable.
- **A decimal** (money, a rate) is text, `decimalField({ precision, scale, min? })` from `src/core/dto/decimal.dto.ts` with the size of its column (R99, [database.md](database.md) §3): `"12.5"` arrives as `"12.50"`; a JSON number, a value that would be rounded or one with too many digits is a 400 on the field.
- **Built-in messages** keep the wording of Zod 3 (D92): `builtInMessage` (`src/config/validation-messages.ts`), given to every parse by `validate()` and `parseEnv()`. A message in the schema wins; on a format (`z.guid('…')`, `z.email('…')`) it also replaces *Required*, so write one there only when it fits a missing value too.
- **Arrays in a request** always carry `.max()` (R95), vendor payloads included: validation collects an issue per wrong element, so an array without a bound lets one request take the memory of the process. `test/openapi.e2e.test.ts` fails with the endpoint and the field when `maxItems` is missing from the document.
- **Dictionaries with checked values** (`z.record(z.string(), z.number())`) have the same weakness, and neither Zod nor R95 bounds them: the answer stays small (§4), the memory validation takes does not. Prefer a `{ key, value }` array with `.max()`; where a dictionary is unavoidable, count its keys before its values are read: `z.record(z.string(), z.unknown()).refine((all) => Object.keys(all).length <= 100, { error: '…' }).pipe(z.record(z.string(), z.number()))`.
- **Free-form dictionaries**: `validate({ body, preserveKeys: ['metadata'] })` — the listed top-level fields are neither checked for casing nor converted. In public contracts prefer `{ key, value }` arrays.
- **Vendor payloads**: `validate({ body, bodyKeys: 'verbatim' })` keeps the vendor's casing — only in `*.webhook.*` files ([auth-and-inbound.md](auth-and-inbound.md) §5).

## 3. snake_case in both directions

- **Responses**: every key is snake_case — converted by `ApiResponse.toJSON()` and `globalErrorHandler`. Never convert casing by hand.
- **Requests (body & query)**: clients send snake_case. Any other casing (`fullName`, `full-name`) is rejected with 400 `ERR_NON_SNAKE_CASE_KEY`, `details` naming each key as sent (within the bounds of §4). Accepted payloads are converted to camelCase before Zod, so DTOs stay camelCase. Route params are not converted.
- **Known limitation — response dictionaries**: `preserveKeys` applies to requests only; a dictionary echoed in a response is converted too (`{ someKey: 1 }` → `{ some_key: 1 }`). A response-side opt-out is added only when a real need appears.
- **TypeScript**: no snake_case identifiers anywhere (ESLint `@typescript-eslint/naming-convention`); only SQL names in Drizzle schemas are snake_case ([naming.md](naming.md)).

## 4. Envelopes

`message` is in the language negotiated from `Accept-Language` (§6). Examples show the default (`id`).

```json
{
  "success": true,
  "status_code": 200,
  "message": "Daftar pengguna berhasil diambil",
  "data": [{ "id": "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", "full_name": "John Doe", "is_active": true }],
  "meta": { "current_page": 1, "per_page": 10, "total_items": 42, "total_pages": 5 }
}
```

`meta` appears only on paginated lists. A cursor list (§8) has another one, without a total: `"meta": { "per_page": 20, "next_cursor": "WyIt…" }`, with `next_cursor: null` on the last page.

```json
{
  "success": false,
  "status_code": 400,
  "message": "Validasi data gagal. Silakan periksa kembali input Anda",
  "error": {
    "type": "VALIDATION_ERROR",
    "code": "ERR_INVALID_INPUT",
    "origin": "APP",
    "details": [{ "field": "email", "message": "Invalid email address format" }]
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-09-24T04:42:51.000Z"
}
```

Built in one place (`buildErrorBody()` in `src/core/response/error-response.ts`, used by `globalErrorHandler` and `notFoundHandler`):

- No `data` field on errors.
- `error.code` only from `APP_ERROR_CODES` (the platform) or from the codes a module defines with `defineErrorCodes()` (§5): an `'ERR_*'` literal or a dynamically built code anywhere else in `src/` is rejected by ESLint `ERROR_CODE_SYNTAX_RULES`.
- `error.origin` is `APP`, or the integration code for an external failure; `EXTERNAL_SERVICE_ERROR` also carries `error.vendor_name` (from `INTEGRATION_REGISTRY`).
- `details[].field` is always snake_case (`address.postal_code`); Zod field messages are not translated (known limitation).
- A validation error lists at most the first 100 problems, and a field name over 200 characters is cut and ends in `…` (D96, `validate()`): every entry repeats the whole path, so without a bound a request of 29 KB took an answer of 24 MB, and as much in the log. A client that shows every mistake of a longer list validates it itself first.
- A 500 (`InternalServerError` or an unknown error) never exposes its message or details — they are logged only.
- A 429 or 503 with `retryAfterSeconds` sends `Retry-After`.

## 5. Semantic errors

Business failures **throw** an `ApiError` subclass from `src/core/errors/`: `new XError(message, { details?, origin?, code? })` — `code` overrides the class default with a more specific registry code. A plain `throw new Error` / `throw Error` in `src/modules/**` is rejected by ESLint `MODULE_ERROR_RULES`.

| Class | HTTP | `error.type` | `error.code` | Use |
|---|---|---|---|---|
| `ValidationError` | 400 | `VALIDATION_ERROR` | `ERR_INVALID_INPUT` (default) · `ERR_INVALID_JSON` · `ERR_NON_SNAKE_CASE_KEY` | Schema not met · body not valid JSON · key not snake_case (`field` = the key as sent) |
| `BadRequestError` | 400 | `BAD_REQUEST` | `ERR_BAD_REQUEST` | Business rule violated |
| `UnauthorizedError` | 401 | `UNAUTHORIZED` | `ERR_UNAUTHORIZED` (default) · `ERR_AUTH_TOKEN_EXPIRED` · `ERR_AUTH_TOKEN_INVALID` · `ERR_AUTH_INVALID_CREDENTIALS` · `ERR_AUTH_REFRESH_INVALID` · `ERR_AUTH_REFRESH_REUSED` | No `Authorization` · access token expired / invalid · login failed (deliberately not distinguished) · refresh token invalid · old refresh token reused (session revoked) |
| `ForbiddenError` | 403 | `FORBIDDEN` | `ERR_FORBIDDEN` (default) · `ERR_PERMISSION_FORBIDDEN` · `ERR_PERMISSION_ESCALATION_FORBIDDEN` · `ERR_CSRF_ORIGIN_FORBIDDEN` · `ERR_SELF_LOCKOUT_FORBIDDEN` | Access denied · permission missing (`requirePermission`) · giving a permission the caller does not hold (RBAC admin API) · origin not allowed on a cookie endpoint · admin locking out their own account |
| `NotFoundError` | 404 | `NOT_FOUND` | `ERR_NOT_FOUND` (default) · `ERR_ROUTE_NOT_FOUND` | Entity not found · no such route (`notFoundHandler`) |
| `ConflictError` | 409 | `CONFLICT` | `ERR_CONFLICT` | Unique value already taken — map `isUniqueViolation()` to it, never a 500 |
| `PayloadTooLargeError` | 413 | `PAYLOAD_TOO_LARGE` | `ERR_PAYLOAD_TOO_LARGE` | Body over the limit |
| `TooManyRequestsError` | 429 | `TOO_MANY_REQUESTS` | `ERR_RATE_LIMITED` (default) · `ERR_AUTH_LOGIN_LOCKED` | Global limit · refused attempts per IP on the self-authenticated prefixes · a caller's own quota (`rate_limit_rpm`) · too many login attempts per (email, IP); optional `retryAfterSeconds` |
| `ServiceUnavailableError` | 503 | `SERVICE_UNAVAILABLE` | `ERR_SERVICE_UNAVAILABLE` | A core dependency (database) is down, or the server is too busy for this work; optional `retryAfterSeconds` |
| `ExternalServiceError(kind, message, { integration, details? })` | 502 / 504 | `EXTERNAL_SERVICE_ERROR` | `ERR_EXT_TIMEOUT` · `ERR_EXT_UNREACHABLE` · `ERR_EXT_ERROR` | Vendor failure; the vendor's status and body are never forwarded ([integrations.md](integrations.md)) |
| `InternalServerError` | 500 | `INTERNAL_SERVER_ERROR` | `ERR_INTERNAL` | Broken invariant; its message is logged, never sent |

Inbound-channel refusals use their own registry codes (`ERR_WEBHOOK_*`, …): [auth-and-inbound.md](auth-and-inbound.md). Every platform code with its status, type and meaning: `ERROR_CATALOG` (`src/core/errors/error-catalog.ts`, tested against the classes); which codes each endpoint sends: [docs/api/README.md](../api/README.md) (generated, [openapi.md](openapi.md) §6).

**A code of your own** (D101) — when a client must tell one failure from another of the same status; otherwise the class default with a clear message is enough. Define it in `<module>.errors.ts`, never in `src/core/`:

```typescript
export const ORDER_ERRORS = defineErrorCodes({
  ORDER_ALREADY_SHIPPED: {
    type: 'CONFLICT', // the class that throws it; the HTTP status follows (409)
    meaning: { id: 'Pesanan sudah dikirim', en: 'The order was already shipped' },
  },
});

throw new ConflictError(ORDER_MESSAGES.ALREADY_SHIPPED, {
  code: ORDER_ERRORS.ORDER_ALREADY_SHIPPED, // sent as ERR_ORDER_ALREADY_SHIPPED
});
```

- List it on the route: `errors: [{ status: 409, codes: [ORDER_ERRORS.ORDER_ALREADY_SHIPPED] }]`. The contract guard and the documents treat it like a platform code; `openapi:check` shows it as `safe`.
- The key is `UPPER_SNAKE_CASE` and starts with the module's name. A code that already exists stops the application at start.
- Not for `EXTERNAL_SERVICE_ERROR` (the failure kind picks the code) and `INTERNAL_SERVER_ERROR` (a 500 tells the client nothing).

## 6. Localized messages (`id` / `en`)

- Every message sent to a client is a `LocalizedMessage` (`{ id, en }`; the type requires every supported locale): cross-cutting ones in `I18N_MESSAGES` (`src/core/i18n/messages.ts`), domain ones in `src/modules/<name>/<name>.messages.ts` (`<NAME>_MESSAGES`; functions such as `userNotFoundMessage(id)` for parameterized text).
- String literals as the message of `new ApiResponse(...)`, `new XError(...)` or an error `details[].message` in `src/modules/**` are rejected by ESLint `MODULE_ERROR_RULES`. `InternalServerError` is exempt: its text is log-only.
- The language comes from `Accept-Language` (RFC 9110: q-value order, `en-US` → `en`, unsupported → `DEFAULT_LOCALE`, default `id`), is stored in the request context (`getLocale()`), and is announced with `Content-Language` + `Vary: Accept-Language`.
- `Error.message` stays English (uniform logs); translation happens when the envelope is built.

```typescript
// users.messages.ts
export const USER_MESSAGES = {
  CREATED: { id: 'Pengguna berhasil dibuat', en: 'User created successfully' },
} as const satisfies Record<string, LocalizedMessage>;
```

## 7. Routes & versions

- Plural kebab-case nouns, no verbs; at most two levels, the second only for details owned by a header (`/<headers>/:id/<details>[/:childId]`) — anything deeper is a new top-level resource.
- The version is code, not configuration: modules register on the `v1` router in `createApp()` (`v1.route('/<module>', router)` → `<API_BASE_PATH>/v1/<module>`); a breaking change on a live endpoint is a new router (`v2`). `[review-only]`.

## 8. List queries (sort, search, filters)

Every paginated list takes one query shape (D41, R85), built from `src/core/dto/list-query.dto.ts` in the module's DTO and turned into SQL by its repository:

```
GET /api/v1/users?page=2&per_page=20&sort=-created_at,full_name&q=ada&role=admin&created_from=2026-10-01T00:00:00Z
```

| Part | Wire | Rules |
|---|---|---|
| Pagination | `page`, `per_page` | as `paginationQuerySchema` (§2); `meta.total_items` counts the rows matching **the same** filters |
| `sort` | comma-separated wire names, `-` = descending | only fields in the module's `<NAME>_SORTABLE`; at most `MAX_SORT_KEYS` (3), each once; the repository always adds `id` last, so rows that tie never repeat or vanish between pages; absent = the repository default (newest first) |
| `q` | free text | only on lists that declare it; trimmed, 1–`MAX_SEARCH_LENGTH` (100) characters; a case-insensitive **substring** (`ILIKE`) over the module's search columns, `%` `_` `\` matched literally |
| Filters | one typed field each, snake_case | declared in the DTO with Zod (an enum, `booleanQueryField` for `true`/`false`, `instantRangeQuery('<prefix>')` for `<prefix>_from` / `<prefix>_to`, inclusive, `from` ≤ `to`) — never a generic operator syntax (`filter[x][gte]`) |
| Anything else | — | **400** naming the parameter (`Unknown query parameter`): `strictListQuery()` refuses what it does not know, so a typo or a filter the list lacks cannot return unfiltered rows silently. The DTO type holds exactly the declared fields, so a misspelled filter in the repository does not compile, and `ranges` accepts only prefixes the shape declares |

The allowlist has two halves, kept apart by the layers: the DTO names the sortable fields (`<NAME>_SORTABLE`, the contract), the repository maps each one to a column and names the search columns (`ListColumns`, a missing column does not compile; a DTO with `q` over a repository without search columns fails loudly instead of filtering nothing) — `database.md` §6. Column names never come from input. Sort or filter a column only when it is indexed or the table stays small; `q` scans its columns (a `pg_trgm` index helps large tables).

### Cursor lists (D120)

`page` is the default. A list takes `cursor` instead — never both — when it keeps growing or is scrolled ("load more"): comments, activity, events. `page=9000` reads and throws away every row before it, and a row that arrives between two pages repeats another one; a cursor list does neither, as long as the field it sorts by does not change. What it gives up: a total, and jumping to a page.

```
GET /api/v1/projects/:projectId/comments?per_page=20&sort=-created_at
GET /api/v1/projects/:projectId/comments?per_page=20&sort=-created_at&cursor=WyIt…   ← meta.next_cursor of the page before
```

- **Same as above**: `per_page`, `q`, the typed filters, the allowlists, and the 400 for an unknown parameter, `page` included. The DTO starts from `cursorQuerySchema(<NAME>_SORTABLE)` (`src/core/dto/cursor-query.dto.ts`) and is finished with `strictListQuery()`; the route documents `cursorItem` ([openapi.md](openapi.md) §2); the controller answers with `{ perPage, nextCursor }`.
- **`sort`**: one field, and only one the table has an index for ([database.md](database.md) §6). Absent = newest first. Offer only fields that keep the value they were inserted with (`created_at`, a number that is never edited): a row whose `updated_at`, name or price changes between two pages is missed or comes twice.
- **The cursor is opaque**: a client sends back what it got, with the same `sort` and filters, until it is `null`. A broken one, or one of another order, is a 400 naming `cursor`. It is not signed and holds only the sort value and the id of a row the client has seen: the permission, the owner and the filters are checked on every page. So never sort by a column the response leaves out.
- **Not a change feed**: a row counts from the moment its transaction started, so one that commits late can land behind a cursor. A client that must not miss a row needs another mechanism.
- Changing an existing list from `page` to `cursor` is `BREAKING` for its clients: give it a new route.

Every list mounted in `createApp()` is checked by `test/list-query.e2e.test.ts` (it takes `page` or `cursor` with the `meta` that belongs to it, documents `sort`, refuses an unknown parameter and a column outside its allowlist), modules of `bun run scaffold` included. Validation messages are English, like every Zod message (§4).
