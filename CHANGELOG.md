# Changelog

All notable changes to this boilerplate are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/) — what MAJOR, MINOR and PATCH mean for a project created from it: [git-workflow.md](docs/standards/git-workflow.md) §1.1. A project created from the boilerplate takes a release the way §1.2 there describes. The IDs (`D13`) point to [docs/decisions.md](docs/decisions.md).

## [Unreleased]

**MINOR.** The files feature makes PDFs: a job of its own lays one out with `pdfmake`, with no file or address of its definition, and the server keeps serving meanwhile. A project takes it without changing its own code or setting a variable, and there is no new migration; `pdfmake` is a new dependency. A project that started with `--no-files` gets none of it. The API contract of the platform only gains error codes (a safe change for `openapi:check`); the example `orders` gains one route.

### Added

- **PDF** (D137, [files.md](docs/standards/files.md) §12): `pdfDownload()` (`src/core/files/pdf/`) makes a PDF from a definition in pdfmake's terms, as data (`PdfDefinition`), in the job `write-pdf` of the runner (D136): a table repeats its header rows on every page it runs over, `{page}` and `{pages}` number the pages in a header or footer line, and the font is Roboto as the pinned `pdfmake` 0.3.16 brings it (Latin, Greek, Cyrillic, Vietnamese). An image, attachment, embedded file or SVG image that points to a path or an address is refused, and nothing is fetched: beside pdfmake's access policies, the job's own `node:fs` and `fetch` open nothing but its fonts and pdfkit's data while it lays out; an image goes in as a `data:` URL. The PDF is made whole before the answer (20 MB at most by default). New error codes: `ERR_FILE_PDF_TOO_LARGE` (beyond the limits of a job) and `ERR_FILE_CLIENT_GONE` (the client left while it was made); a full line is the 503 `ERR_FILE_JOBS_BUSY`. The example `orders` has `GET /orders/:id/pdf?timezone=` (permission `read`).
- `withoutIdleLimit(c, work)` (`src/core/files/job/idle-limit.ts`): a `GET` that waits for a job is no longer cut by Bun's 10 silent seconds while the job is in line or at work; the limit comes back for the answer.
- Tests read a PDF back with another library, `unpdf` (a new dev dependency, with `@types/pdfmake`); `setup --no-files` removes the three packages.

### Changed

- An import whose client leaves while its workbook is read, after it arrived whole, answers `ERR_FILE_CLIENT_GONE` like a PDF, no longer `ERR_FILE_UPLOAD_INCOMPLETE`, which stays for a connection that ends during the upload; the code is in the contract of the example import route, and its meaning now names both cases. Nobody receives that answer: only the log changes.
- `files.md` §11 says plainly that a job is given no secret but is no sandbox: it runs as the user of the server.

## [6.2.0] - 2027-01-01

**MINOR.** The files feature reads Excel imports and runs heavy work in processes of its own: a workbook is read by a job without environment or database, with limits on time, memory and output, and the server keeps serving meanwhile. A project takes it without changing its own code or setting a variable: every new setting has a default, and there is no new migration. A project that started with `--no-files` gets none of it. The API contract of the platform only gains error codes (a safe change for `openapi:check`); the example `project-tasks` gains two routes.

### Added

- **Excel imports** (D136, [files.md](docs/standards/files.md) §10): `readSpreadsheetImport()` reads the first sheet of a workbook sent as the request body (`withReceivedWorkbook()`, like an upload) and checks every row with the schema of the DTO; `importTemplateDownload()` makes its template from the same columns. Every row or none: a wrong row is a 400 `ERR_FILE_IMPORT_INVALID_ROWS` naming its cell (`B3`), at most 100. The example `project-tasks` has `POST /projects/:projectId/tasks/import` and `GET /projects/:projectId/tasks/import/template` (permission `create`). New setting with a default: `FILES_IMPORT_MAX_ROWS` (10,000). New error codes: `ERR_FILE_IMPORT_NOT_WORKBOOK`, `ERR_FILE_IMPORT_UNREADABLE`, `ERR_FILE_IMPORT_HEADERS_MISMATCH`, `ERR_FILE_IMPORT_NO_ROWS`, `ERR_FILE_IMPORT_TOO_MANY_ROWS`, `ERR_FILE_IMPORT_INVALID_ROWS`. The body of an import is limited by `FILES_MAX_BYTES`, so a route of the project's own needs its entry in `BODY_LIMITS` (`src/app.ts`), or every workbook over `HTTP_BODY_LIMIT_BYTES` is a 413.
- **Heavy work in a process of its own** (D136, [files.md](docs/standards/files.md) §11): `jobRunner` (`src/core/files/job/`) runs a job in a process without environment or database, killed after `FILES_JOB_TIMEOUT_SECONDS` (30), above `FILES_JOB_MAX_MEMORY_MB` (256, read from Linux; elsewhere only the other limits hold, and the log says so) or when it writes too much; `FILES_JOB_CONCURRENCY` (2) at once and `FILES_JOB_QUEUE_LENGTH` (20) waiting, then a 503 `ERR_FILE_JOBS_BUSY` with `Retry-After`. No job outlives its request, the shutdown or its server. A job starts in an empty folder of its own (0700, removed after it, or by the job itself when its server dies) with `--no-env-file`, because Bun reads `bunfig.toml` and `.env` from its working folder even without variables, and one planted in a shared `/tmp` would run code in every job. The workbook of an import is read there: the malicious one that unpacks into 300 MB is a 400 at the memory limit, and the server keeps serving. All new settings have defaults: a project sets nothing. Size the server for `FILES_JOB_CONCURRENCY` × `FILES_JOB_MAX_MEMORY_MB` (512 MB by default) beside its own memory, with a memory limit on the container, and run it from the sources as the image does: a server that is only the `bun run build` bundle cannot start a job ([deployment.md](docs/deployment.md) §2).

### Changed

- The line of images of uploads is a `WorkQueue` (`src/core/files/work-queue.ts`), shared with the jobs; it behaves as before.
- CI: the job `docker` also runs the job runner in the production image (Alpine), the memory limit included.
- The setup wizard, `--no-files` and the init-project skill name what the feature files brings beside the storage: the Excel and CSV export and import, and the runner of heavy jobs.

## [6.1.0] - 2027-01-01

**MINOR.** New optional feature, files: uploads whose type is read from their content, downloads and signed links on disk or S3, a daily cleanup of unused uploads, and Excel and CSV exports of a list. A project takes it without changing its own code or setting a variable: without `FILES_STORAGE` production runs as before. A project with its own table `files`, folder `src/core/files`, `src/modules/files` or `storage/` (now ignored by Git and Docker), route `/files`, permission `files.create` or variables named `FILES_*` takes it with `--no-files` (*Added* below). The API contract of the platform only gains routes; nothing in it breaks.

### Added

- **Files, a new optional feature** (D128, [files.md](docs/standards/files.md)): the contents of files on disk or S3 behind one interface (`src/core/files`), and the table `files` whose rows belong to the user who uploaded them (`src/database/files`). It asks for no setting: without `FILES_STORAGE` production runs as before and says in its log that files are switched off. New migrations: `files`, `files_stored_at`, and `project_attachments` for the example. Where the contents go: `FILES_STORAGE` (`disk` or `s3`), `FILES_DISK_PATH` (in production an absolute path on a volume), `FILES_S3_ENDPOINT`, `FILES_S3_REGION`, `FILES_S3_BUCKET`, `FILES_S3_ACCESS_KEY_ID`, `FILES_S3_SECRET_ACCESS_KEY` and `FILES_S3_TIMEOUT_MS` (default 30 s) ([files.md](docs/standards/files.md) §3); with `s3` the server refuses to start when `AWS_SESSION_TOKEN` or `S3_SESSION_TOKEN` is set, because Bun would send it with every storage request. A project of its own with a table `files`, a folder `src/core/files`, `src/modules/files` or `storage/`, a route `/files`, a permission `files.create` or variables named `FILES_*` takes this release with `--no-files` ([git-workflow.md](docs/standards/git-workflow.md) §1.2).
- **Uploads** (D130, D133, [files.md](docs/standards/files.md) §5): `POST /files` takes a JPEG, PNG, WebP, PDF or XLSX as the request body, tells the type from the content, writes images anew without their metadata (at most 25 megapixels; two at a time, 20 more wait), and stores the file for its uploader (permission `files.create`). `FilesRepository.attach()` gives it to a record; the example `project-attachments` shows how (D131, D138). New settings with defaults: `FILES_MAX_BYTES`, `FILES_MAX_IMAGE_PIXELS`.
- **Downloads and links** (D131, D132, [files.md](docs/standards/files.md) §7): `FileStorage.download()` streams a file and `FileStorage.link()` makes a signed link of 5 minutes for `<img src>`, on disk and on S3. The example `project-attachments` serves both under its own permission. A handler answers with a file by returning a `DownloadResponse` (R103), documented with `describeEndpoint({ response: { file } })`. New setting with a default: `FILES_LINK_TTL_SECONDS`. Guide for frontends: [files-guide.md](docs/files-guide.md).
- `bun run files:purge` deletes uploads no record used within 24 hours (D139), and what an upload left that broke off (D140): schedule it daily ([deployment.md](docs/deployment.md) §5). With S3 the bucket also needs a lifecycle rule for incomplete uploads (§2 there). On disk it runs only in a folder the server marked at start (`.files-root`), so a container without the volume deletes nothing; a file that fails for its own reason is skipped and stops no other.
- **Excel and CSV exports** (D135, [files.md](docs/standards/files.md) §9): `spreadsheetDownload()` in `src/core/files/spreadsheet/` sends the rows of a list as XLSX (`hucre`, streaming) or CSV while they are read a page at a time, with the filters and the scope of the list; `assertExportable()` refuses more than `FILES_EXPORT_MAX_ROWS` (new setting with a default: 100,000) with a 400 before anything is sent. Text is never a formula, decimals and long numbers are exact, times are in the zone asked for. The example `project-tasks` has `GET /projects/:projectId/tasks/export`, with the migration `project_tasks_created_index` for it. New packages: `hucre` (pinned), `read-excel-file` for tests; `bun run setup --no-files` removes both, from `bun.lock` too.
- `DownloadResponse` sends `inline` only for JPEG, PNG, WebP and PDF, whatever the handler asked, and logs a content that fails on the way before it cuts the connection.
- **A body limit per route** (D134): `BODY_LIMITS` in `src/app.ts`, an optional part of `buildApp()`. `describeEndpoint({ fileBody })` documents a body that is a file.
- `ServiceUnavailableError` takes `retryAfterSeconds`, sent as `Retry-After` like that of a 429.
- `bun run setup --no-files`, a question of the wizard, and `bun run feature:enable files`.

### Changed

- `secureHeaders()` leaves a security header alone that a handler set itself; before, it replaced it. The API document lists `Retry-After` on 503 too.
- `bun run feature:enable` also adds the packages of a feature to `package.json`, and its next steps name `bun install` and `db:migrate`.
- The production image has the folder `/data/files` for `FILES_STORAGE=disk`; `docker compose --profile full` keeps files on a volume.
- CI: the job `integration` runs the storage tests against an S3 server (`versity/versitygw`, variables `TEST_S3_*`; without them those tests are skipped), and the job `docker` checks that the production image can store files on a volume.
- **Releases come in smaller steps** (D127, [git-workflow.md](docs/standards/git-workflow.md) §1.1): a fix goes out at once as a PATCH and a finished capability as a MINOR; breaking changes are collected for one planned MAJOR.
- [raw-queries.md](docs/standards/raw-queries.md) §1 says how to write a `Temporal` value in hand-written SQL: as it is, it fails when the query runs.

## [6.0.0] - 2026-12-26

**Breaking (MAJOR).** The database driver is `postgres` 4: a project that writes SQL by hand or calls the driver itself checks its code, as *Upgrading a project* below says. Fixed: a connection lost inside a transaction could damage the data of another request, in every earlier release. New: lists that stay fast to their last page, many rows stored at once, and records that belong to a user. The API contract of the platform does not change.

### Added

- **Cursor lists** (D120, [http-contract.md](docs/standards/http-contract.md) §8) for a list that keeps growing or is scrolled: `findCursorList()` in `BaseRepository` and `AppendOnlyRepository`, `findCursorListForParent()` in `DependentRepository`, `cursorQuerySchema()` for the request, `cursorItem` for the documents. Page 10,000 costs as much as page 1, and a row that arrives in between repeats or hides nothing; there is no total. The field it sorts by must keep its value: `updatedAt` is refused. Lists with `page` do not change.
- **Many rows at once** (D122, D123, [database.md](docs/standards/database.md) §6): `createMany()`, `createManyForParent()` and `appendMany()` store a whole list or nothing of it, whatever its length. Behind them, for repositories: `txHost.runNested()`, work that can be undone on its own inside a transaction ([transactions.md](docs/standards/transactions.md) §1.1).
- **A unique value the application makes up** (D124): `retryUnique()` in the bases writes again with a new number while the named index refuses it. `isUniqueViolation(error, index)` asks about one index.
- **Records that belong to a user** (D107, [database.md](docs/standards/database.md) §6): `AppendOnlyRepository` has `rowScope()` and `scopeValues()` like `BaseRepository`, for its reads, totals, `append()` and `appendMany()`, and `scoped()` for a read of your own. A repository that overrides nothing sends the same SQL as before.
- The example `project_comments` (D121, migration `0014`): comments of a project as a cursor list. Only a project that kept the examples gets it.

### Changed

- **The driver is `postgres` 4** (D126), for the lost connection under *Fixed*. The repositories and the API do not change; see *Upgrading a project* for a project that calls the driver or writes SQL itself. While PostgreSQL refuses connections (it is down, or starting), a query now fails at once instead of waiting; the first query after a pause of at most one second tries to connect again, so requests are answered about a second after the database is back.
- An agent opens the pull request itself once you allowed it ([git-workflow.md](docs/standards/git-workflow.md) §3.2); approving and merging stay with you.
- The API documents of the example `PUT /projects/:projectId/budget` say that an `amount` left out stays as it is, and `null` clears it.

### Fixed

- **A connection that is lost inside a transaction no longer harms another request** (D126). The transaction failed, but its later statements, its COMMIT or its ROLLBACK reached the transaction of another request on the same connection: that one was half stored and reported as a success, or stored although it was undone, or never ended. Whatever closes the connection is enough; tried with a session ended by the server, `idle_in_transaction_session_timeout` and a broken network. **Every earlier release is affected.**
- **A transaction ends only after everything that joined it** (D125, [transactions.md](docs/standards/transactions.md) §1.2). When one part of a `Promise.all` inside `@Transactional()` failed, the others went on after the rollback: their writes could be stored all the same, an update could lose its `record_changes` row, and a late statement could run inside the transaction of another request and make it fail. A `create` that PostgreSQL refused during the COMMIT undid everything, while the transaction was reported as a success. What is still sent after the end is now refused with an `InternalServerError` ("Work was still running after its transaction had ended"): a project that sees it has work it does not await. A write a repository sends itself joins with `this.txHost.join()`.
- **The log line of a failed query holds at most 2,000 characters of its SQL**: one failed insert of 5,000 rows wrote 589 KB.
- **A date outside the years 0001 to 9999 is a 400 on its field** (`instantField`, `calendarDateField`), also when only its offset moves it out, or a time after the last microsecond of 9999. `?created_from=0000-01-01T00:00:00Z` answered 500 on every list with a time filter. The same check now guards the `expires_at` of a permission grant.

### Upgrading a project

On a branch, with every gate green before you start. Tried on two projects set up from v5.0.0 — one with the partner gateway and SQL of its own, one without the gateway, with the examples kept and a filled database —, each with scaffolded modules; the update installed `postgres` 4.4.0.

`postgres` 4 ([its own notes](https://github.com/porsager/postgres#upgrading-from-v3)) changes what a project wrote itself with the driver or with `sql` (steps 2 to 5); repositories built on the bases need nothing.

Came to v5.0.0 from an older release? Read steps 3 to 5 of its guide below again, they were corrected: modules of your own below the example `projects` can still be open to other users, and a `real` column can have lost digits.

1. Take the release as [git-workflow.md](docs/standards/git-workflow.md) §1.2 describes. No table of the platform changes: `bun run db:generate` writes a migration only with the example `projects` kept (`project_comments`), and it must run before the new version starts.
2. **Values in hand-written SQL** (`sql` of Drizzle or of the driver): a boolean, a `bigint`, a `Buffer`, a `Date` or an array is sent without a type, and PostgreSQL decides from the query. Nothing changes next to a column of the type of the value. Next to a column of another type the value is now read as that type: a `Buffer` written to a `text` column is stored as its text (`hi`, before `\x6869`), and a `bigint` too large for the `integer` column it is compared with is an error (`22003`), before no match. Where nothing says the type, or the value is part of an expression (`${id} + 1`, `coalesce(${n}, 0)`: a large `bigint` now fails there, a small one does not), add a cast: `${flag}::boolean`, `${id}::bigint`. In a client of its own (`postgres(…)` that Drizzle does not wrap, so not `sqlClient`) this also concerns a `Date`: `${day} - interval '1 day'` and `date_trunc('day', ${day})` now fail, write `${day}::timestamptz`. A project with much SQL of its own can set `infer: true` in `src/database/connection.ts` first, which types a boolean and a `bigint` as version 3 did, and add the casts later.
3. **`sql.array(…)` of the driver is gone**: pass the array itself, with a cast (`${ids}::uuid[]`). Inside Drizzle's `sql`, which spreads an array into a list, write `${sql.param(ids)}::uuid[]`.
4. **The driver refuses** a statement on a transaction that has ended (`UNSAFE_TRANSACTION`) and a COMMIT that PostgreSQL answered with a rollback (`TRANSACTION_ROLLED_BACK`). Code that sees one has work it does not await.
5. **A client of its own** (`postgres(…)`) that serves requests needs the `backoff` of `src/database/connection.ts`: without it, every query can fail for 10 to 20 seconds more after the database is back ([database.md](docs/standards/database.md) §1).
6. `bun run validate:full`, `bun run build` and `bun run test:int`. The type check names `sql.array`; the values of step 2 show only when the query runs, so read each one that no test runs (`git grep -nwE 'sql|sqlClient' -- src scripts` finds them; search for a client of your own by its name).

## [5.0.0] - 2026-12-25

**Breaking (MAJOR).** Bun 1.5.0 needs `await` before `expect(…).rejects` / `.resolves`, and a decimal column of a project is written with `exactDecimal()`: a project changes its own code, as *Upgrading a project* below says. New: rows that belong to a user, exact decimals, and a server that refuses to start on a database behind its code. The API contract of the platform does not change.

### Changed

- **Bun 1.5.0** instead of 1.3.0 (`packageManager`, `@types/bun`, both Docker images, R84). What a project notices: `expect(promise).rejects` / `.resolves` return a promise and need `await` — without it the test goes on before the assertion ran; `bun run lint` names each one (`no-floating-promises`). During a shutdown Bun closes idle kept-alive connections at once instead of answering on them; running requests still finish, and a connection that has sent only part of a request is waited for up to `SHUTDOWN_TIMEOUT_SECONDS`.
- **A request header sent twice is joined with a comma** (Bun ≥ 1.4); before, the last one won. With `TRUST_PROXY_HOPS` of 2 or more and proxies that add their own `X-Forwarded-For` line, the client IP is now the right one; a repeated `X-Request-ID` is replaced, and a repeated signature header is refused.
- **The example `projects` belongs to its creator** (`owner_id`, migration `0012`): another user gets a 404 on its routes and those of its tasks and budget, a super admin too. Only a project that kept the examples notices; the fields of `projects` do not change.
- **The example `project_budgets` has an `amount`** (D115, migration `0013`): an optional exact decimal, never negative.
- **ESLint refuses `numeric(`, `decimal(`, `real(` and `doublePrecision(` in schema files** (R24): a decimal column is `exactDecimal()`.
- **The server refuses to start while a migration of the code has not run** (D116–D118, R100, [database.md](docs/standards/database.md) §4), and names it; before, only a database without tables stopped it. A database ahead of the code is accepted. The role of `DATABASE_URL` must be able to read the migration table.
- **`bun run db:migrate` prints why a migration failed** (D119): it is a script of its own instead of `drizzle-kit migrate`, which ended with code 1 and no message. It refuses a migration older than the newest one the database has run, which was passed over in silence before, and `--help` no longer runs the migrations. A wrong configuration now stops it before the migrations instead of after them. It reads `DATABASE_URL` and `drizzle/`, no longer `drizzle.config.ts`: a project that changed `out`, `migrations` or the credentials there changes `scripts/lib/migrate.ts`, `src/index.ts` (the journal) and `src/database/migration-gaps.ts` (the migration table) too, and the tests that name them.
- Bun 1.5 counts more lines in the coverage report: a file just above the limit of 90% can fall below it.

### Added

- **Taking an update has one way** (D112, [git-workflow.md](docs/standards/git-workflow.md) §1.2): the difference between what `setup` makes of both releases, instead of porting commits. `package.json` comes along, so `boilerplate.version` and `boilerplate.commit` move with it.
- **Rows that belong to a user** (D107–D109, R98, [database.md](docs/standards/database.md) §6): a repository limits itself with `rowScope()` and `scopeValues()`, for reads, totals and locks; `ChildRepository` now has `parentScope()` like `DependentRepository`. `scopeUserId()` is the signed-in user, and refuses without one. A repository that overrides nothing sends the same SQL as before; one that already had a `parentScope()` gets the same rows, with parentheses around its condition: a test that compares the exact SQL text needs them too.
- **Exact decimals** (D113, D114, R99, [database.md](docs/standards/database.md) §3): `exactDecimal()` columns, `decimalField()` for requests, `decimalString()` for responses, and `sumDecimals()` / `compareDecimals()`. Text from the request to the table, never rounded without a word. How to write a CHECK is a standard now too.
- A test that passwords get the full argon2id cost everywhere but in tests (`hashOptionsFor()` in `src/core/security/password.ts`); the hashes do not change.

### Upgrading a project

On a branch, with every gate green before you start. Tried on two projects set up from v4.0.0 — one with the partner gateway, one without it and with the examples kept —, each with scaffolded modules, a decimal column and tests of its own; the second also with a filled database.

1. Take the release as [git-workflow.md](docs/standards/git-workflow.md) §1.2 describes; it changes the four pins of Bun together. Install exactly that Bun (README → *Prasyarat* for mise) before `bun install`.
2. `bun run lint`: put `await` before every assertion it names and make the test `async`. Lint does not see `expect(asyncFunction).toThrow(…)`, which no longer waits either: search for it and write `await expect(asyncFunction()).rejects.toThrow(…)`.
3. Only with the example `projects` kept: `bun run db:generate` writes `ADD COLUMN "owner_id" uuid NOT NULL`, which fails on a table with rows. Replace its three statements about `owner_id` (column, foreign key, index) with the text of the boilerplate's `drizzle/0012_project_owner.sql`, and keep the others in the file, with `--> statement-breakpoint` between them: the `amount` of `project_budgets` and changes of your own. No gate notices a statement that is missing there. The text of `0012` gives each project to the user who created it, and stops with the list of those without one. Stop the old version before it runs: that one inserts projects without an owner. In modules of your own below `projects` return `ownedProjects()` from `parentScope()` ([database.md](docs/standards/database.md) §6): the scaffold does not do it, and another user goes on reading and changing their rows.
4. Only with decimal columns of your own: replace `numeric('x', { precision, scale })` with `exactDecimal('x', { precision, scale })`. The type in the database does not change (`bun run db:check` says so; it asks for a migration when a default was a number, or the scale was left out). A column in Drizzle's `mode: 'number'` becomes text, in the API too if you send it: that is a breaking change for its clients. **A `numeric` without a size, a `real` and a `double precision` change their type, and that migration rounds the stored values without a message**: first look for rows that would lose decimals (`SELECT id, x FROM t WHERE x::text::numeric <> round(x::text::numeric, 2)`, with your scale) and choose the scale by them. For a `real` and a `double precision` also end the generated `SET DATA TYPE` with `USING x::text::numeric`: without it PostgreSQL takes 6 digits of a `real`, and `1234567.9` becomes `1234570.00`. Until then, disable the rule on that line with the reason.
5. Only when the application connects with another database role than the one that runs the migrations: before the new version starts, grant it the right to read the migration table ([deployment.md](docs/deployment.md) §3); without it the server refuses to start. A database whose migrations were not run by `db:migrate` or `drizzle-kit migrate` (SQL run by hand, `drizzle-kit push`, a dump without the schema `drizzle`) is refused as well: create the table if it is missing (`CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)`) and add a row per migration it has, as [database.md](docs/standards/database.md) §4 describes for a single one.
6. `test/migrations.test.ts` now fails when your migrations are not in the order they were generated. Check then whether every shared database has run the one it names: it may have been passed over. [database.md](docs/standards/database.md) §4 says how to add it, and where to list it afterwards.
7. `bun run validate:full`, `bun run build` and `bun run test:int`. A test of your own that sends a request over a kept-alive connection during a shutdown finds it closed.

## [4.0.0] - 2026-12-24

**Breaking (MAJOR).** A project adds its own error codes, configuration, public routes and inbound channels without editing `src/core` (D101–D106), so later updates of the platform meet fewer of its edits. For that, names and lists moved: a project follows *Upgrading a project* below. The API contract does not change.

### Added

- **A module defines its own error codes** (D101) in `<module>.errors.ts` with `defineErrorCodes()`: status, meaning, the contract guard and the API documents follow, without editing `src/core/errors/`. Codes a project added to `APP_ERROR_CODES` keep working.
- **A project adds its own inbound channel** (D103): an `InboundChannel` in `INBOUND_CHANNELS` (`src/app.ts`) states the prefix, guard, headers and errors of callers that do not use an access token; the rate limits, `authenticate()` and the API documents follow.
- **A project states its own public routes** (D105): `PUBLIC_ROUTES` is a list in `src/app.ts`, read by `authenticate()` and the API documents.
- **The table conventions are a function**, `schemaViolations(schema, { appendOnlyTables, permanentUniqueIndexes })` in `test/helpers/table-conventions.ts` (D105); an entry of `PERMANENT_UNIQUE_INDEXES` without a reason now fails too.
- `defineCachePrefix()`: a cache prefix kept outside `cache-keys.ts`, refused when it exists (D103).
- **Every change is reviewed before it is finished** (R97, D110): the standard `docs/standards/code-review.md`, the skill `review-code`, a step in `finish-change` and a *Review* section in the pull request template. Areas of higher risk need a reviewer who did not write the change; the verdict names the content it read.

### Changed

- **`src/core` and `src/database` import `src/config/platform`** (D102), the configuration groups of the platform, no longer the barrel `src/config`, which belongs to the project. So do `src/utils` and the platform's own modules (`auth`, `health`, `rbac`, `users` and those of the partner gateway). A project that added files there, or edited those modules, changes that import; dependency-cruiser (`platform-config-only`) names them.
- **The partner gateway is a feature of its own, `src/core/partner`** (D103, D104). A project with the gateway imports `currentPartner`, `requirePartner` and `setAuthenticatedPartner` from there, no longer from `core/middlewares` and `core/context`; `src/core/security/partner-credentials` is there too, its codes are `PARTNER_ERRORS`, its cache keys `PARTNER_CACHE_KEYS` (same Redis keys). The contract guard allows those codes on the gateway's routes only, no longer on every route. In `docs/api/openapi.json` the six `ERR_PARTNER_*` codes move to the end of the shared list: run `bun run openapi:update` once; no operation changes.
- **`PUBLIC_ROUTES` moved from `src/core/security/public-routes.ts` to `src/app.ts`** (D105). A project that added entries moves them there; until then their routes answer 401, never open. `isPublicRoute()` takes the list as its first argument, and `authenticate()` takes `publicRoutes` instead of `isPublic`.
- **The request pipeline moved from `src/app.ts` to `buildApp()` in `src/core/app`** (D106). `src/app.ts` keeps the lists and the routes of the project; `createApp()` is called as before. A project that changed the pipeline itself (a middleware of its own, another order) moves that change to `src/core/app/build-app.ts`; webhook receivers are registered with `webhooks.route('/<vendor>', router)` instead of `app.route(\`${webhooksPath}/<vendor>\`, router)`.
- `AppErrorCode` also covers the codes a module defines, so it no longer indexes `ERROR_CATALOG`: `errorRegistry.entryOf(code)` answers for every code (D101).
- `APPEND_ONLY_TABLES` takes the platform's tables from `PLATFORM_APPEND_ONLY_TABLES`; a project keeps its own entries where they are (D105).
- `bun run acceptance` without an environment asks which one provides PostgreSQL and Redis (dev, test or none) instead of only saying that it skips the database stage, and its verdict names every stage that was not tested.
- `openapi:check` and `openapi:update` write a `safe` or `docs` change of a shared component once, with its count, and only the items of a list that changed: one new error code gave 514 lines of 2 KB, now two lines. Labels are unchanged, and a `BREAKING` change still names every operation.
- `bun run acceptance` draws one board on a terminal, redrawn in place — a row per combination with its stages, the step it is at and the time — instead of a line per step, and the plan of the menu no longer repeats the steps of every combination. A pipe or a log file still gets a line per step.
- `bun run acceptance` runs up to four combinations at once: `--jobs <n>` or a question in the menu (`--jobs 1` = one after another, as before). `--clean` says when it could not check for leftover databases.
- `bun run setup` removes the boilerplate's own work plans from `docs/plans/` (D111); the guide on writing plans stays.
- The type `Actor` accepts `<channel>:<caller>` of any channel.

### Fixed

- `bun run acceptance` ends when the cleanup of a combination fails (PostgreSQL went away): that combination fails with the reason, the others go on and the table is printed. Before, the run stopped there, without its table.
- Ctrl+C during `bun run acceptance` waits for a cleanup that is already running; it could exit before the database was dropped.
- `.gitignore` ignores only the `logs/` folder of the root: a module named `logs` was never added to Git.

### Upgrading a project

On a branch, with every gate green before you start. Tried on two projects set up from v3.0.0, with and without the partner gateway, each with scaffolded modules (`module`, a record, `webhook`, and `partner` where it applies) and an edit of its own in every place named below.

1. **Take what `setup` makes of both releases, not the commits.** This release edits files `bun run setup` had changed in your project (it removed the marked regions), so porting the commits ([git-workflow.md](docs/standards/git-workflow.md) §1.2) conflicts in some 26 files, 20 of them for no reason of yours, and without the partner gateway it also names files you do not have. Repeat your setup on both tags — name, title and options as in `package.json` → `boilerplate.setup`, plus `--no-partner` when `boilerplate.features.partner` is `false` — and apply the difference:

   ```bash
   git fetch upstream --tags
   url=$(git remote get-url upstream); tmp=$(mktemp -d); git init -q "$tmp/diff"
   for v in v3.0.0 v4.0.0; do
     git clone -q --branch "$v" "$url" "$tmp/$v"
     (cd "$tmp/$v" && bun install && bun run setup <name> --title "<Title>" <options>)
     git -C "$tmp/diff" --work-tree="$tmp/$v" add -A
     git -C "$tmp/diff" commit -qm "setup of $v"
   done
   git fetch -q "$tmp/diff" HEAD:boilerplate-v4
   git diff --binary boilerplate-v4~1 boilerplate-v4 -- . ':!docs/api' ':!drizzle' ':!CHANGELOG.md' ':!package.json' | git apply -3
   ```

   It applies everything or nothing: when it names a file you deleted, exclude that one too (`':!<path>'`) and repeat the last line. Once it applied, with or without conflicts: `git branch -D boilerplate-v4`, and delete the folder `$tmp`. No table and no dependency changes in this release.
2. **Resolve the conflicts**, in the files below and only where you edited them (`theirs` is the new release):
   - `src/app.ts`: take the new version. Your imports, `WEBHOOK_VENDORS` and `v1.route(…)` lines stay; put back the rest. A webhook receiver is `` webhooks.route(`/${vendor.vendor}`, router) ``, your public routes follow `...AUTH_PUBLIC_ROUTES` in `PUBLIC_ROUTES`, and a middleware of your own or another order goes into `src/core/app/build-app.ts` ([bootstrap.md](docs/standards/bootstrap.md) §1).
   - `src/core/security/public-routes.ts` and its test: take the new version, the list is gone from there.
   - `src/core/errors/error-catalog.ts`: keep your entries, under the new type `PlatformErrorCode`.
   - `src/database/schema/append-only-tables.ts`: `...PLATFORM_APPEND_ONLY_TABLES` plus your entries.
   - `docs/standards/structure.md`: both sides.
3. **Look for these two first — no compiler or lint rule finds them:**
   - A public route you forgot to move answers 401. It is never open. The same goes for an `authenticate({ basePath })` you mounted yourself (a `/v2`): without `publicRoutes` it now knows none.
   - A route that itself sends one of the partner codes (`ERR_PARTNER_…`) names it in `describeEndpoint({ errors: [{ status: 403, codes: [PARTNER_ERRORS.PARTNER_ROUTE_FORBIDDEN] }] })`: the contract guard allowed them everywhere before. A test of that route now gets a 500; production is unchanged.
4. **Replace the names that moved.** `bun run typecheck` names each one that is left. Only `src/app.ts` and modules may import `src/core/partner` (dependency-cruiser `core-without-partner`): a file of yours in `src/core`, `src/database`, `src/utils` or `src/integrations` that reads the partner takes the caller from `getActor()` (`partner:<code>`) instead, or moves into a module.

   | v3.0.0 | v4.0.0 |
   |---|---|
   | `isPublicRoute(method, path)` | `isPublicRoute(PUBLIC_ROUTES, method, path)` |
   | `authenticate({ basePath, isPublic })` | `authenticate({ basePath, publicRoutes, channels })` |
   | `ERROR_CATALOG[code]` with an `AppErrorCode` | `errorRegistry.entryOf(code)` (may be `undefined`); `ERROR_CATALOG` takes a `PlatformErrorCode` |
   | `buildOpenApiDocument(…, { requiresPartnerSignature })` | `inbound: { basePath, channels }` |
   | `isPartnerRoute(path)`, `PARTNER_ROUTE_PREFIX` | `inboundChannelOf(channels, path) !== undefined` (`src/core/security/inbound-channel`; inside `buildApp()` the list is `channels`) |
   | `currentPartner`, `requirePartner`, `partnerAuth` and its types from `core/middlewares` | `src/core/partner` |
   | `setAuthenticatedPartner`, `getAuthenticatedPartner`, `AuthenticatedPartner` from `core/context/request-context` | `src/core/partner` |
   | `RequestContext.partner` | `getAuthenticatedPartner()` |
   | `core/security/partner-credentials` (`hashPartnerApiKey`, `issuePartnerApiKey`, `issuePartnerSecret`, `partnerSecretCipher`, …) | `src/core/partner` |
   | `APP_ERROR_CODES.PARTNER_…` | `PARTNER_ERRORS.PARTNER_…` |
   | `CACHE_KEYS.partnerCredential()` · `.partnerNonce()`, `CACHE_PREFIX.PARTNER_…` | `PARTNER_CACHE_KEYS.credential()` · `.nonce()` (same Redis keys) |
   | `CACHE_TTL.PARTNER_CREDENTIAL` · `PARTNER_CREDENTIAL_MISS` | `PARTNER_CACHE_TTL.CREDENTIAL` · `CREDENTIAL_MISS` |
   | `I18N_MESSAGES.PARTNER_HEADERS_MISSING`, … | `PARTNER_MESSAGES.HEADERS_MISSING`, … (`src/core/partner/partner.messages`) |

5. **Configuration read by the platform**: `bun run lint:arch` (`platform-config-only`) names every file of `src/core`, `src/database`, `src/utils` and the modules `auth`, `health`, `rbac`, `users`, `partner-credentials` and `partner-gateway` that imports `src/config`. For a group of the platform, import `src/config/platform`; for `partnerConfig`, in a module, `src/config/partner`. A group of your own is not in there: give it a checked barrel `src/config/<group>.ts` (`export * from './<group>.config'`, then `configLoader.assertValid()`), import that, and add `'^src/config/<group>\\.ts$'` to `to.pathNot` of `config-through-barrel` in `.dependency-cruiser.cjs` — on a line of its own, first in the list, so that `feature:enable` can still merge the file.
6. **Set `boilerplate.version` (`4.0.0`) and `boilerplate.commit` (`git rev-parse 'v4.0.0^{commit}'`) in `package.json`.** `bun run feature:enable` starts from that commit: with the old one it refuses, with conflicts in 13 files.
7. `bun run openapi:check`: without the partner gateway nothing changed. With it, only the six `ERR_PARTNER_…` codes moved in the shared list: `bun run openapi:update`.
8. `bun run validate:full`, `bun run build`, `bun run env dev test:int`.

## [3.0.0] - 2026-12-23

**Breaking (MAJOR, D95).** The boilerplate moves to Zod 4 (D90–D95), which closes the high advisory GHSA-mrhx-c7xc-m3w5 in `zod`, and bounds the answer to a refused request (D96, *Security*: every earlier release is affected). The API contract, the validation messages clients see and the ids they may send stay as they were; the schemas a project wrote itself need the edits of *Upgrading a project* below.

### Added

- **Every array a client can send has a `.max()`** (R95, D94): `test/openapi.e2e.test.ts` names each one without. Zod 4 is safe only then: an array without a bound still collects an issue per wrong element.
- **ESLint refuses `z.uuid()`** (R96, D93): ids are `z.guid()`, which accepts every UUID PostgreSQL stores.
- `test/validation-behaviour.e2e.test.ts` locks what a client sees of the validation library.

### Changed

- `zod` 4.6, `hono-openapi` 1.7. OpenAPI hints are written with Zod's own `.meta()` instead of `.openapi()` (D91).
- The built-in validation messages keep the wording of Zod 3 (D92, `src/config/validation-messages.ts`), with two differences: a refused enum value is no longer quoted in `details[].message`, and a wrong number reports one problem where it could report two.
- `.int()` refuses numbers outside the safe integer range (±(2^53 − 1)) with a 400; before, they reached the database.
- A validation error lists at most the first 100 problems in `error.details`, and a field name over 200 characters is cut and ends in `…` (D96).

### Removed

- `zod-openapi`, and with it `import 'zod-openapi/extend'` and `.openapi()`.

### Security

- `zod` 4.6.7 closes GHSA-mrhx-c7xc-m3w5 for arrays with a `.max()`; its entry in `AUDIT_EXCEPTIONS` is gone.
- **The answer to a refused request is bounded** (D96). Each entry of `error.details` repeats the whole path to a key, so a body of 29 KB with keys nested in each other took an answer of 24 MB and a log entry of the same size, on public routes such as `POST /auth/login` too. Every earlier release has this weakness; the fix needs nothing of Zod 4 (`src/core/middlewares/validate.ts`, `findNonSnakeCaseKeys`), so a project can port it first.

### Upgrading a project

On a branch, with every gate green before you start:

1. **Port the commits** of this release outside the example modules ([git-workflow.md](docs/standards/git-workflow.md) §1.2). Its warning about renames applies here: this release edits the example modules `orders` and `projects`. Then `bun install`.
2. **Read your schemas for these six changes first — no compiler or lint rule finds them:**
   - `z.unknown()` and `z.any()` fields are now required: add `.optional()` where the field may be absent.
   - `.default()` after a `.transform()` is now the finished value, not an input to transform. Where both have the same type (`z.string().transform(clean).default(' X ')`) nothing complains: write `.prefault()` to keep the old meaning.
   - `.default()` followed by `.optional()` now fills the default in; before, an absent field stayed absent.
   - `z.iso.datetime()` needs the seconds: `2026-01-01T00:00Z` passed before (`instantField` is not affected).
   - Three formats accept less: `z.base64url()` refuses `=` padding, `z.ulid()` a first character above `7`, `z.emoji()` plain digits, `#` and `*`.
   - A message on a format (`z.guid('Bad id')`) also answers for a missing value: `z.guid({ error: (issue) => (issue.input === undefined ? 'Required' : 'Bad id') })` keeps both.
3. **Replace the old forms.** `bun run typecheck` and `bun run lint` name every one that is left:

   | Zod 3 | Zod 4 |
   |---|---|
   | `z.string().uuid()` | `z.guid()` — not `z.uuid()`, although the deprecation notice says so |
   | `z.string().email()` · `.url()` · `.datetime()` | `z.email()` · `z.url()` · `z.iso.datetime()` |
   | `z.string().trim().email('…')` | `z.string().trim().check(z.email('…'))` |
   | `.openapi({ … })` · `.openapi({ ref: 'X' })` | `.meta({ … })` · `.meta({ id: 'X' })`; drop `import 'zod-openapi/extend'` |
   | `createSchema(schema, { schemaType: 'input' })` | `z.toJSONSchema(schema, jsonSchemaOptions('input'))` |
   | `z.record(value)` | `z.record(z.string(), value)` |
   | `z.nativeEnum(E)` · `a.merge(b)` | `z.enum(E)` · `a.extend(b.shape)` |
   | `.passthrough()` · `.strict()` on a new object | `.loose()` · `z.strictObject({ … })` |
   | `{ message: '…' }` in `.refine()` | `{ error: '…' }` (`ctx.addIssue({ message })` stays) |
   | `{ required_error, invalid_type_error }` | `{ error: (issue) => (issue.input === undefined ? '…' : '…') }` |
   | `z.ZodIssueCode.custom` · `error.errors` | `'custom'` · `error.issues` |
   | types `ZodTypeAny` · `ZodEffects<S, Out, In>` | `ZodType` · `ZodPipe<S, ZodTransform<Out, In>>`, or no annotation |
   | `.optional().transform(f)` | the key is now required in the output type; `.transform(f).optional()` when `f` does nothing with `undefined` |

   The mechanical ones at once (Perl comes with Git): `git ls-files -z 'src/**/*.ts' 'test/**/*.ts' | xargs -0 perl -pi -e 's/z\.string\(\)\.uuid\(/z.guid(/g; s/z\.string\(\)\.(email|url)\(/z.$1(/g; s/\.passthrough\(\)/.loose()/g; s/z\.ZodTypeAny/z.ZodType/g; s/z\.ZodIssueCode\.custom/'"'custom'"'/g; s/\.openapi\(\{ ref:/.meta({ id:/g; s/\.openapi\(/.meta(/g; s/z\.nativeEnum\(/z.enum(/g; s/^import .zod-openapi\/extend.;\n//'`, then `bun run format`.
4. **Bound your request arrays**: `bun test test/openapi.e2e.test.ts` lists those without `.max()`. A maximum narrows the contract (`BREAKING` in step 5): choose one above what your clients send. Dictionaries with checked values (`z.record(z.string(), z.number())`) are not listed and need a bound too ([http-contract.md](docs/standards/http-contract.md) §2).
5. `bun run openapi:check`: apart from the maximums of step 4, a `BREAKING` line is a schema that changed its meaning — go back to step 2. Four are only worded differently: the `pattern` of `.startsWith()` / `.endsWith()` (`^a` → `^a.*`), a `format` the document did not name before (`jwt`, `nanoid`, `cuid2`, `base64`, `cidrv4`, and the three of step 2), `z.iso.time()` (its `pattern` instead of `format: time`) and a nullable union of literals (one `anyOf` inside another). Then `bun run openapi:update` (`--allow-breaking` for the maximums).
6. `bun run validate:full`, `bun run build`, `bun run env dev test:int`.

## [2.2.0] - 2026-12-23

**MINOR.** A project can bring back a feature it was set up without (`feature:enable`), and five weaknesses are fixed, each with a gate or test that keeps it fixed: requests cut by a shutdown, query values in the log, configuration errors reported one group at a time, schema changes without a migration, and vulnerable dependencies (D78–D90). The API contract is unchanged. When porting: new variable `SHUTDOWN_TIMEOUT_SECONDS` (optional); a project's own config groups and calls to `rbacService` that change access need a small edit, described below. Known: the high `zod` advisory stays open until Zod 4 (D90).

### Added

- **`bun run feature:enable <feature>`** (D78–D82, D84): brings back a feature `bun run setup` pruned — first `partner` — from the boilerplate release the project started from. It replays setup without and with the feature and merges the difference three ways into the project's files; modules added with `bun run scaffold` do not conflict with it, and documentation the project rewrote is left alone and listed; it writes nothing on a conflict in the code, on uncommitted changes or with `--dry-run` ([project-setup.md](docs/standards/project-setup.md) §4.3). `package.json` → `boilerplate` now records `features` and the answers of `setup`; the older `partner` boolean is still read.
- **Acceptance combination 4**: `setup --no-partner`, a module of its own, then `feature:enable partner` — the same files as a project that kept the gateway, its gates pass and it answers signed calls over HTTP.
- **`bun run db:check`** (R92, D89), part of `validate` and CI: fails when a schema file has a change without a migration, showing the missing SQL. A project that ports it runs `bun run db:generate` first if it fails.
- **`bun run deps:audit`** (R94, D87) and the CI job `audit`: fail on a known high or critical vulnerability in a production dependency. Exceptions are written in `AUDIT_EXCEPTIONS` with a reason and a review date; the first one is `zod` (GHSA-mrhx-c7xc-m3w5), fixed only in Zod 4.

### Changed

- **RBAC service split**: `rbac.service.ts` keeps the effective permissions, their cache and `forget`; every change of access moves to `RbacAccessService` (`rbac-access.service.ts`) — no behaviour change. A project that imported `rbacService.assignRole` and the like imports them from `rbacAccessService` now.
- **API contract documents** (D77): a module with several routers gets an index file and one file per router — `docs/api/rbac.md` becomes an index with `docs/api/rbac/{me,permissions,roles,user-access}.md`; file titles name every tag they cover. Run `bun run openapi:update` after porting the generator.
- **Every configuration error in one report** (R58, D88): the app used to stop at the first invalid group, so a new deployment was fixed one restart at a time. A project with its own `src/config/<group>.config.ts` changes its last line to `configLoader.load(build<Group>Config)` (`load-config.ts`) and imports configuration only from `src/config`; `load-config.test.ts` and `lint:arch` name what is left.

### Fixed

- **A shutdown no longer resets running requests** (D85): on `SIGTERM` / `SIGINT` they get up to `SHUTDOWN_TIMEOUT_SECONDS` (new, default 5) to finish before the database and Redis close; a second signal ends the waiting. Closing the database now takes at most 3 seconds, so the default stays below Docker's 10. A project with a longer limit raises the grace period of its platform too ([deployment.md](docs/deployment.md) §3).
- **Starting on a database that was never migrated** ends with one `fatal` log line that names `bun run db:migrate`, not with an uncaught query error.

### Security

- **Dependencies**: `axios` 1.22.0 with `follow-redirects` 1.16.3 (three high advisories: custom credential headers could follow a redirect to another host), `hono` 4.13.27, and 13 more minor and patch updates. The documentation portal has its own update pull requests now (`vite` 8.4.5 closes a critical advisory of its development server). `typescript-eslint` 8.76 refuses a fake cast straight to a class (`{} as CacheService`): a project's own tests may need `as unknown as <Class>`.
- **Query values stay out of the log** (R59, D86): a failed query was logged with its parameters (an email, a password hash). The logger now writes errors with the SQL text, the SQLSTATE, the constraint and the stack, never the values; `err.postgres` holds the PostgreSQL fields. Code that logs only the text of an error uses `safeErrorMessage()` ([logging.md](docs/standards/logging.md) §1.1). `seed:admin`, `db:sync-permissions` and `auth:purge-tokens` print a failed query the same way (`safeErrorReport()`). Alerts that matched the parameters or `detail` in `err` need changing.

## [2.1.0] - 2026-11-08

**MINOR.** Administrators save RBAC checklists — the permissions of a role, the roles and the extra permissions of a user — in one request each, from catalogs that tell the frontend which boxes a save would refuse (D72–D76). The API changes are additive; one behaviour is stricter: revoking now needs the permissions it takes (D74).

### Added

- **RBAC checklists** (D72, D73): `GET /permissions/options` and `GET /roles/options` list every choice at once (not paginated) with `grantable`; `PUT /roles/:id/permissions`, `PUT /users/:id/roles` and `PUT /users/:id/permissions` save a whole relation in one transaction, writing only the difference and answering `added` / `removed` / `unchanged` (`updated` for grants). The per-item routes stay. Frontend guide: `docs/auth-guide.md` (*Layar checklist RBAC*).
- The 403 `ERR_PERMISSION_ESCALATION_FORBIDDEN` names each permission the caller lacks in `details` (`field` = the key).

### Changed

- **Revoking needs what it takes** (D74): unmapping a permission from a role, revoking a role or an extra permission from a user now needs every permission taken, like giving it — an administrator with fewer permissions than before may now get a 403 there. A permission that no longer counts (retired, deleted) is taken without it.
- **Acceptance coverage** (R91): every `bun run setup` option is classified in `SETUP_OPTION_COVERAGE` (`scripts/lib/acceptance.ts`); one that changes what a project contains must be chosen by an acceptance combination and left out by another, so a new setup option cannot ship untested.
- Dependencies: `hono` 4.13.16, `@scalar/hono-api-reference` 0.12.17, `temporal-polyfill` 1.0.7, `globals` 17.14.0, `knip` 6.44.1 — after pulling, run `bun install --frozen-lockfile` (a plain `bun install` can leave `knip`'s own `zod` 4 out and fail `lint:deps`).

### Upgrading a project

1. Port the commits of this release outside the example modules (`git log v2.0.0..v2.1.0`, [git-workflow.md](docs/standards/git-workflow.md) §1.2); no migration — `bun run env dev db:migrate` syncs the two new permissions `user-roles.update` and `user-permissions.update` (D75).
2. Only `super_admin` holds them at first: map them to the administrator roles that use the user checklists (`PUT /api/v1/roles/:id/permissions`, with `roles.read` / `permissions.read` for the catalogs — see the table in `docs/auth-guide.md`).
3. Frontends saving a checklist send the whole set: what is left out is revoked — the default role `user` and the `expires_at` / `note` of a grant included.

## [2.0.0] - 2026-11-07

**Breaking (MAJOR, D61).** Authorization moves from one role per user to permissions kept in the database (D46–D61, D64–D71): every route names the permission it checks, administrators manage roles, role permissions, menu permissions and per-user grants through an API, and no administrator can give more than they hold. The role leaves the access token and the `users` table. Every local command now names its environment (D62). A project that is already set up follows *Upgrading a project* below.

### Added

- **Permissions in the database** (D47–D56): tables `permissions`, `roles`, `role_permissions`, `user_roles`, `user_permissions` (own UUID v7 ids, soft delete = revocation, unique among live rows, ready for tenancy through one filter, `rbacScope()`). System roles `super_admin` (holds every permission, cannot be changed) and `user` (given to every new user, D59).
- **Permission registry in code** (D47–D49, D60): each module declares `<module>.permissions.ts` (`crudPermissions` / `definePermissions`, a constant per action); `src/permissions.ts` collects them; `bun run db:migrate` syncs them (also `bun run db:sync-permissions`), retiring keys the code dropped (D67); the server refuses to start while a key is missing.
- **Effective permissions per request** (D52, D53): roles ∪ unexpired grants, cached per user (`RBAC_PERMISSION_CACHE_TTL_SECONDS`, default 60) and dropped after every change commits (`afterCommit`, D63, R88): a revocation applies to the next request, no new login.
- **Guards** `requirePermission(<CONST>.<action>)`, `requireSelfOrPermission(param, …)`, `allowAnyUser()`; 403 `ERR_PERMISSION_FORBIDDEN`; OpenAPI `x-allowed-callers`. **Rule R89** (`test/route-permissions.e2e.test.ts`): every `/v1` route is in exactly one category, a guard refuses before validating, routes and registry name the same permissions.
- **RBAC admin API** (module `rbac`): `/roles` (CRUD, permissions of a role), `/permissions` (every permission with the endpoints it opens — read from the routes, D47 — and menu permissions `menu.…`), `/users/:id/roles`, `/users/:id/permissions` (grants with `expires_at` and `note`), `GET /me/permissions` for the frontend.
- **Scaffold**: every user-channel template generates `<module>.permissions.ts`, checks a constant on every route and registers `.all` in `src/permissions.ts`.
- **Acceptance** stage C: the RBAC flow over HTTP (a role, a user given it) and `test:int` of the new project.
- **Plans** end with a closing review and carry review checkpoints (`docs/plans/README.md`, D71); **rule R90** (`test/docs-sync.test.ts`): every decision ID cited has its row in `docs/decisions.md`, and code never cites a plan.
- `bun run start:<dev|test|stg|demo|prod>` and `bun run env <environment> <command>` (D62, R87).

### Changed

- **No escalation**: whoever maps a permission, gives a role or a grant, or restores a role must hold every permission involved; `super_admin` is given and taken only by a super admin, never from oneself (403 `ERR_SELF_LOCKOUT_FORBIDDEN`) or the last active holder (409); another user's account (email, password, active flag, delete, restore) is changed only by someone holding every permission it holds — 403 `ERR_PERMISSION_ESCALATION_FORBIDDEN` (new code).
- `users` responses carry `roles: string[]` (read-only); `role` is gone from the login response, `GET /auth/me`, the user DTOs and the list filters.
- `bun run seed:admin` gives the `super_admin` role (`--promote` too).
- `bun run openapi:check`: a new code in the shared `error.code` enum of error responses is a safe change, no longer hundreds of `BREAKING` ones.
- **CI job `docker`**: the tools image migrates with the same environment as the production image (database, Redis, JWT, partner keys), as a deployment gives it ([deployment.md](docs/deployment.md) §3) — `db:migrate` now also syncs the permission registry through the application configuration. A project with its own CI takes the same change.
- `.env` is no longer used: commands load `.env.<environment>` only and refuse while `.env` or `.env.local` exists; `bun run setup` creates `.env.dev`.

### Removed

- `requireRole`, `requireSelfOrRole`, `ROLES`, `DEFAULT_ROLE`, the `role` claim of the access token (an older token that still carries it is accepted; the claim is ignored) and the column `users.role` (`0010_rbac.sql` moves it into `user_roles`, `0011_drop_users_role.sql` drops it).
- `bun run dev` (use `bun run start:dev`).

### Upgrading a project

A project created from 1.x ports this release like any other ([git-workflow.md](docs/standards/git-workflow.md) §1.2) — in this order, on a branch, with a backup of every database it upgrades:

1. **Environment** (D62): rename `.env` to `.env.dev` (and keep one file per environment); `bun run dev` becomes `bun run start:dev`, database commands become `bun run env dev <command>`.
2. **Platform code**: cherry-pick the commits of this release outside the example modules and `drizzle/` (`git log v1.2.0..v2.0.0 -- src/core src/database scripts test docs/standards src/modules/rbac src/modules/users src/modules/auth src/permissions.ts src/app.ts`).
3. **Schema and data — your own migrations**, never the boilerplate's `drizzle/`: `bun run db:generate` for the five RBAC tables, then append the hand-written data part of the boilerplate's `0010_rbac.sql` (after `-- Data (hand-written`) to that migration: it creates the system roles, one role for every other `users.role` value, and a `user_roles` row for every user — `admin` becomes `super_admin`. Deploy, check every user has their role, **then** generate the migration that drops `users.role` (two steps, [deployment.md](docs/deployment.md) §3).
4. **Each of your modules**: add `<module>.permissions.ts` (`crudPermissions('<module>', '<words>')` or `definePermissions` for actions of its own) and register `.all` in `src/permissions.ts`; on every route replace `requireRole('admin')` with `requirePermission(<CONST>.<action>)`, `requireSelfOrRole` with `requireSelfOrPermission`, and a route for every signed-in user gets `allowAnyUser()`. `test/route-permissions.e2e.test.ts` names every route still missing one.
5. **Code that read the role**: `currentUser().role` and the `role` claim no longer exist — ask for a permission instead; tests use `authorize(createTestApp(), [<keys>])` / `signedIn(<keys>)` instead of a role.
6. `bun run env dev db:migrate` (migrations + permission sync), map the new permissions to your roles (`PUT /api/v1/roles/:id/permissions/:permissionId` as a super admin), then `bun run openapi:update --allow-breaking` (the contract loses `role`), `bun run validate:full`, `bun run build`, `bun run env dev test:int`.
7. **Frontends**: stop reading `role` from the login response; show menus and buttons from `GET /api/v1/me/permissions`; handle 403 `ERR_PERMISSION_FORBIDDEN` / `ERR_PERMISSION_ESCALATION_FORBIDDEN` ([auth-guide.md](docs/auth-guide.md)).

## [1.2.0] - 2026-10-31

The documentation portal (`docs-site/`) reads like a framework's documentation. A project that is already set up takes it by porting the four portal commits (`docs-site/`, `test/docs-portal.test.ts`, `.github/workflows/deploy-docs.yml`, [git-workflow.md](docs/standards/git-workflow.md) §1.2), then `bun install` inside `docs-site/`; nothing outside the portal changes.

### Added

- **Portal layout**: the content column grows with the screen instead of Starlight's fixed 45rem, and long paths in table cells wrap — wide tables no longer scroll sideways on a desktop (D43).
- **Portal look**: an accent palette that passes WCAG AA in both themes, self-hosted fonts (no request to a third party), a logo, and the version of `package.json` next to the title (D44, D45).
- **Portal home and navigation**: a home page with a four-step start, the architecture pillars and links to every area; each page dated from its source's last commit, with "Edit page" to the source file (never for the generated API contract); the API Reference group starts folded (D45).
- **Rule R86** (`test/docs-portal.test.ts`) keeps all of it in place.

## [1.1.0] - 2026-10-30

Nothing to port for a project that is already set up: both changes concern starting a new project.

### Added

- **Setup**: `bun run setup` starts the new project's own `CHANGELOG.md` on the first setup — one line names the boilerplate release it came from, then an empty `[Unreleased]`; the boilerplate's entries stay readable from its tags ([project-setup.md](docs/standards/project-setup.md) §1). `bun run acceptance` checks it.

### Changed

- **Starting a project**: clone a release tag (`git clone --branch vX.Y.Z`, then `git switch -c main`) instead of `main`, so `package.json` → `boilerplate.version` names the code the project really started from (README quickstart, [project-setup.md](docs/standards/project-setup.md) §1, skill `init-project`).
- **Releasing the boilerplate**: every tag gets a GitHub Release with its changelog entry as notes ([git-workflow.md](docs/standards/git-workflow.md) §1.1).

## [1.0.0] - 2026-10-30

The first release: a production-ready backend on Bun, Hono, Drizzle ORM and PostgreSQL, with Redis as a recommended addition.

### Added

- **HTTP contract**:
  - Controllers return `ApiResponse`; one success and one error envelope.
  - The wire is strict `snake_case` in both directions (D10).
  - Messages in `id` and `en`, chosen by `Accept-Language` (D11).
  - Paginated lists take `sort`, `q` and typed filters; any other parameter is a 400 (D41).
  - `X-Request-ID` is validated or generated (D9).
- **Layers**:
  - `Routes → Controller → Service → Repository`, enforced by dependency-cruiser and ESLint.
  - Request context in `AsyncLocalStorage` (D8); dependency injection by default constructor parameters (D20).
- **Auth**:
  - Every `/v1` route is authenticated unless listed in `PUBLIC_ROUTES` (D7).
  - JWT access tokens (D2) and opaque refresh tokens in an `HttpOnly` cookie, rotated with reuse detection (D1, D3).
  - `Origin` / `Sec-Fetch-Site` check on cookie endpoints (D4); argon2id passwords (D5); role-based access with `requireRole()` (D6).
- **Data layer**:
  - Declarative transactions.
  - Five repository bases: base, child (header-detail), dependent (parent-child, D33), append-only and read-only.
  - Every update and delete is recorded in `record_changes` in the same transaction (D16).
  - UUID v7 keys (D15); a unique-value collision is a 409 (D12).
- **Time**: Temporal, with the runtime and database sessions in UTC and three kinds of time (D13).
- **Inbound channels**:
  - Vendor webhooks under `<base>/webhooks/<vendor>`: fail-closed signature check, idempotent by event id (D23, D28).
  - Refused attempts are rate-limited per IP (D29).
- **Partner gateway** — server-to-server requests under `<base>/v1/partner/*` signed with HMAC, managed through the `partner-credentials` module (D21, D27); optional: `bun run setup --no-partner` prunes it (D39). <!-- partner -->
- **Outbound integrations**: vendor adapters in `src/integrations/<vendor>/` (D25), modules named after their domain (D26).
- **Platform**:
  - Configuration validated at startup by Zod; the app refuses to start on an invalid value.
  - Structured logs (Pino); health `UP` / `DEGRADED` / `DOWN`; graceful shutdown.
  - Redis is fail-open with a key prefix, used for the cache, rate limits and login lockout; the API keeps running without it (D18, D22).
- **API contract**:
  - OpenAPI + Scalar generated from the route code (D17).
  - A reviewed snapshot in `docs/api/openapi.json`; `openapi:check` labels every change `BREAKING`, safe or docs (D34).
  - One generated Markdown file per module, with every error code (D35).
- **Tooling**:
  - `bun run setup` names a new project and removes the example modules, with a wizard or flags (D38).
  - `bun run scaffold` generates modules, dependent modules, webhooks, partner endpoints and integrations from the templates (D31, D36).
  - `bun run acceptance` replays a new developer's path end to end, Docker included (D37).
  - `bun run help` lists every command, and every command answers `--help` (D40).
- **Quality gates**:
  - tsc, ESLint, ls-lint, Prettier, dependency-cruiser and knip.
  - Coverage of at least 95 % globally and 90 % per file (D19), plus guard tests for every rule in `ARCHITECTURE.md` §12.
  - Integration tests; Husky hooks; GitHub Actions jobs `verify`, `integration`, `docker` and `docs`.
- **Deployment**: one `Dockerfile` with a runner image and a tools image for migrations and one-off jobs ([docs/deployment.md](docs/deployment.md)).
- **Documentation**:
  - One standard per topic in `docs/standards/` (D32).
  - A web portal (Astro Starlight).
  - A guide for frontend developers ([docs/auth-guide.md](docs/auth-guide.md)).
  - A guide for partners ([docs/partner-integration-guide.md](docs/partner-integration-guide.md)). <!-- partner -->
  - Rules and skills for AI agents in `.agents/`.
