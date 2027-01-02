# Files

Read this file when: storing, reading or sending the content of a file, attaching a file to a record, configuring where files are kept, exporting or importing a list as Excel or CSV, making a PDF, or running heavy work in a process of its own. Frontend-facing guide: [docs/files-guide.md](../files-guide.md).

---

Files are an optional feature (D128): `bun run setup --no-files` removes it, `bun run feature:enable files` brings it back ([project-setup.md](project-setup.md) §4). Nothing else in `src/core` or `src/database` imports it (R101).

| Part | Where |
|---|---|
| The content, under a key | `FileStorage`, `src/core/files/` (§1) |
| What is known about it: owner, name, type, size, checksum | the table `files`, `FilesRepository` in `src/database/files/` (§2) |
| Receiving a file and checking what it is | `POST /files`, `src/modules/files/`, `src/core/files/upload/` (§5) |
| Attaching it to a record | `FilesRepository.attach()`, example `src/modules/projects/project-attachments/` (§6) |
| Sending it: a download, a link | `FileStorage.download()`, `FileStorage.link()` (§7) |
| Deleting what nobody uses | `bun run files:purge` (§8) |
| Exporting a list as Excel or CSV | `spreadsheetDownload()`, `src/core/files/spreadsheet/`, example `project-tasks` (§9) |
| Importing rows from Excel, its template | `readSpreadsheetImport()`, `importTemplateDownload()`, example `project-tasks` (§10) |
| Heavy work in a process of its own | `JobRunner`, `src/core/files/job/` (§11) |
| Making a PDF | `pdfDownload()`, `src/core/files/pdf/`, example `orders` (§12) |
| Where contents are kept | `FILES_*`, `src/config/files.config.ts` (§3) |

## 1. Storage

```typescript
import { fileStorage, newStorageKey } from '../../core/files';

const storageKey = newStorageKey(); // 2026/12/<uuid>
await fileStorage.save(storageKey, temporaryPath, 'application/pdf'); // the caller removes temporaryPath
const stored = await fileStorage.open(storageKey); // { size, stream() } | undefined
await fileStorage.delete(storageKey); // on disk also what a broken save left (S3: §3); nothing there is no error
```

- **The key is made by `newStorageKey()`**, never from a name a client sent. Every method refuses any other key before the storage sees it, so `../../etc/passwd` never becomes a path (R101).
- **All or nothing**: until the whole content is stored, `open()` finds nothing.
- **A failure is one 503** (`ERR_FILE_STORAGE_UNAVAILABLE`); the reason is in the log only. A storage that fails while `stream()` is read breaks the stream off with the same error: once an answer has begun, its status can no longer change. List the code in the `errors` of a route that uses the storage.
- **The storage is not part of the transaction.** Write the row first, then the content, then the mark that it is there, each committed before the next: `FilesRepository.create()`, `save()`, `FilesRepository.markStored()` (D140). Whatever breaks off, a row leads `files:purge` to the content, or to the part of it that was written. So never inside a transaction: rolled back, it takes the row away and leaves the content.
- A test passes a storage of its own (`createFileStorage({ storage: 'disk', path })` on a temporary folder); the hermetic preload keeps the default one outside the project.
- **Another kind of storage** extends `FileStorage` (`write`, `read`, `remove`, `sign`, `verify`), gets a case in `createFileStorage()`, and passes `describeFileStorage()` (`test/helpers/file-storage-contract.ts`), the one set of tests for every kind.

## 2. The row

- `FilesRepository` sees the uploads of the signed-in user only (R98): another user's file is a 404.
- A row is one content that never changes. A new content is a new file; `storage_key` is unique for good.
- `content_type` is what the content was found to be, `original_name` only a text to show: never a path, never trusted.
- `stored_at` is empty until the whole content is in the storage (D140), and again once `files:purge` starts to delete the file (§8). Such a row exists for nobody: no read of `FilesRepository` finds it and `attach()` answers `not_found`.
- `attached_at` is empty until a record takes the file as its own (D131). Who may read an attached file follows from that record, not from the row here.

## 3. Configuration

| `FILES_STORAGE` | Contents are in | Needs |
|---|---|---|
| empty | `storage/` in the project; in production nowhere: files are switched off, the server starts and warns | nothing |
| `disk` | the folder `FILES_DISK_PATH` | in production an absolute path on a volume, and one server only |
| `s3` | a bucket of Amazon S3 or a compatible service | the bucket, created before and private; `FILES_S3_BUCKET`, `FILES_S3_ACCESS_KEY_ID`, `FILES_S3_SECRET_ACCESS_KEY`; `FILES_S3_ENDPOINT` for a service that is not Amazon |

- At startup the server stores and removes a small content (with a key that may not delete, one stays behind at every start), then logs `File storage is ready`, or a warning with the reason. It starts either way.
- Bun's S3 client has no time limit; `FILES_S3_TIMEOUT_MS` is ours: for a whole request, and while reading for each piece. After it the request fails, while Bun may still finish the upload: its row has no `stored_at`, and `files:purge` deletes both.
- A server that is killed **while** it stores leaves a part of the content that nothing reads. On the disk it is `<key>.part`, and `files:purge` deletes it with the row. On S3 a content above about 5 MB is sent in parts, which stay in the bucket, invisible and paid for: `files:purge` cannot reach them, so the bucket needs a lifecycle rule with `AbortIncompleteMultipartUpload` ([deployment.md](../deployment.md) §2).
- `AWS_SESSION_TOKEN` and `S3_SESSION_TOKEN` are refused with `s3`: Bun would send them along with the keys above, and no option prevents that.
- Both kinds use the same keys: to move from one to the other, copy the contents under their keys, then change the setting.
- What production needs (volume, backup): [deployment.md](../deployment.md) §2.

## 4. Tests against a real S3 server

`test/integration/files.int.ts` runs the same set of tests on the disk and on S3. Without `TEST_S3_ENDPOINT` the S3 part is skipped, and its title says so. CI starts [Versity S3 Gateway](https://github.com/versity/versitygw) next to PostgreSQL. It is one program and needs no Docker, so it runs on a developer machine too:

```bash
mkdir -p /tmp/s3-test
ROOT_ACCESS_KEY=test-access ROOT_SECRET_KEY=test-secret versitygw --port 127.0.0.1:7070 posix /tmp/s3-test
# in another terminal
TEST_S3_ENDPOINT=http://127.0.0.1:7070 TEST_S3_ACCESS_KEY_ID=test-access TEST_S3_SECRET_ACCESS_KEY=test-secret \
  bun run env dev test:int files
```

Each run creates a bucket of its own and removes it. Never point these variables at a storage that holds real files.

## 5. Uploading

```typescript
// Browser: the file itself is the body, not a form.
await fetch(`/api/v1/files?file_name=${encodeURIComponent(file.name)}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${accessToken}` },
  body: file,
}); // 201 { data: { id, original_name, content_type, size_bytes, sha256, created_at } }
```

- **One file per request, as the body** (D130): it goes to a temporary file piece by piece, so twenty uploads of 10 MB add less than 100 MB of memory. `multipart/form-data` is not read, so an HTML form without JavaScript cannot upload.
- **The content decides the type** (D133): JPEG, PNG, WebP, PDF, XLSX, nothing else. HTML called `photo.jpg`, a workbook with macros (known by the name of its part, `vbaProject.bin`) and any other ZIP file are a 400 `ERR_FILE_TYPE_UNSUPPORTED`. That a PDF or XLSX is harmless is not checked: never open one in the server process, and never send one to a browser as a page.
- **Images are written anew**: the place, the camera, comments and anything appended are gone. Only the colour profile is copied as it was sent, or the colours would change: its bytes can be anything, so trust a stored image no more than a PDF. A JPEG is turned the way its metadata said; a PNG or WebP is not (`Bun.Image` reads the orientation of a JPEG only). An animated PNG keeps its first frame, an animated WebP is refused. JPEG and WebP are compressed again (quality 90). `size_bytes` and `sha256` are of the stored file.
- **Limits**: `FILES_MAX_BYTES` (413; only this route, R102) and `FILES_MAX_IMAGE_PIXELS` (400). An image takes about 10 bytes of memory per pixel while it is processed, two at a time: the default of 25 megapixels needs 500 to 650 MB (measured with 22 progressive JPEGs at once). A stored image can be larger than the one that was sent, and than `FILES_MAX_BYTES`.
- **A line for images** (`ImageQueue`): 20 wait behind the two; the next one is a 503 `ERR_FILE_IMAGES_BUSY` with `Retry-After`. A client that goes away leaves the line. PDF and XLSX never wait. The line is one for the server, not one per user: somebody who sends thirty photos at once makes the others wait, so a frontend sends a few at a time.
- **Nothing half**: a connection that breaks off before the whole file arrived and a content that is refused leave no row and no temporary file. A storage or a database that fails, or a server that is killed, while the content is being stored leaves a row without `stored_at`, which nobody sees and `files:purge` deletes with what there is of its content (D140; for the parts of a large one on S3: §3). A client that goes away after its last byte has uploaded a file like any other; `files:purge` takes it when nobody uses it. A server that is killed can also leave `upload-*` in the temporary folder, and so can a shutdown that kills the import job of one (§11): delete those by hand. Where that folder is a `tmpfs`, uploads take memory there instead of disk.
- `files.create` lets a user upload; it opens no file. A new type needs a case in `detectFileType()`, its entry in `FILE_TYPES`, the messages that name the types, and tests with files that only look like it.

## 6. Attaching a file to a record

A record stores the `file_id`; from then on who may read the record may read the file (D131). In the service of the module:

```typescript
@Transactional()
async createProjectAttachment(projectId: string, { fileId }: CreateProjectAttachmentDto) {
  const taken = await this.files.attach(fileId); // FilesRepository: the caller's own uploads only
  if ('refused' in taken) throw attachError(fileId, taken.refused); // 404, or 409 FILE_ALREADY_ATTACHED
  return this.repository.createForParent(projectId, { fileId });
}
```

- **In the transaction that creates the record**: when the record fails, the file is free again.
- **Only through `attach()`**: a table of your own that points to `files` without it keeps `files:purge` from deleting the file, because its foreign key fails. The purge logs and skips it (§8), but has emptied its `stored_at` first, so `FilesRepository` no longer finds it; its content stays.
- **Once and for good**: a file belongs to one record. Of two that take it at the same moment, one gets it. Deleting the record keeps the file attached, so the record can be restored.
- The table has a foreign key to `files` and an `activeUniqueIndex` on it.
- Read the row of an attached file through the repository of the record (`withFiles()` in the example), never through `FilesRepository`: that one only knows the uploads of the caller.

## 7. Sending a file

A module serves the files of its records under its own permission and scope (D131): read the record first, then hand its file to the storage.

```typescript
// service: the 404 of the record comes first, always
const { file } = await this.getProjectAttachmentById(id);
return this.storage.download(file, disposition); // or this.storage.link(file, disposition)

// controller
return new DownloadResponse(await this.service.downloadProjectAttachment(id, disposition));
return new ApiResponse(link, PROJECT_ATTACHMENT_MESSAGES.LINK_CREATED, 200); // { url, expires_at }
```

- **`DownloadResponse`** (R103) sends the content piece by piece, with the type that was found, `nosniff`, `no-store` and a safe name. A handler never builds such an answer itself. The route documents it with `describeEndpoint({ response: { status: 200, description, file: { contentTypes } } })`.
- **`attachment` unless asked otherwise**, and `inline` for images and PDF only: `DownloadResponse` and `link()` decide that, whatever the client wanted ([http-contract.md](http-contract.md) §1). The saved name gets an ending that is true (`page.html` holding a PDF becomes `page.html.pdf`).
- **A link** (D132) is for `<img src>` and for saving a file, which send no access token. Whoever has it can open that one file until `expires_at` (`FILES_LINK_TTL_SECONDS`, 5 minutes): it cannot be taken back, so check the right to read before making one, and never log it.
- **`url` has two forms**: with S3 a complete address of the storage, with `disk` a path of this API (`/api/v1/files/content?token=…`), because the application does not know its public address. A client resolves both the same way: `new URL(url, apiUrl)`.
- The links of S3 are signed in `s3-link.ts`: `Bun.S3Client.presign()` refuses an address above about 960 characters, which a name of about 30 Chinese characters reaches.
- The links of `disk` are signed with a key made from `JWT_SECRET`: changing that secret ends them, and every server needs the same one. A link that is over, was changed or was made up gets one and the same 403 `ERR_FILE_LINK_INVALID`.
- A row whose content is missing is a 503 and an error in the log: the storage is the wrong one, or was damaged.

## 8. Deleting what nobody uses

`bun run files:purge [--hours 24]` deletes the uploads that no record took within that time, rows and contents (D139), and with them the ones that broke off (D140). Schedule it daily ([deployment.md](../deployment.md) §5).

- **A file that a record uses stays**, also when the record is deleted: it can be restored (§6). Deleting such files for good, for a retention rule or a request of a person, is a decision of the project.
- Safe beside running requests: it takes the lock `attach()` takes, so a file is either used and stays, or gone and a 404.
- First `stored_at` is emptied, in a transaction of its own: from then on the file exists for nobody, whatever breaks off. Then the row and last the content go, in a second one: what cannot be deleted keeps its row, is tried again by the next run, and makes this one end with an error. Both changes are in `record_changes`.
- A file that fails for its own reason (a table that points to it without `attach()`, §6) is logged and skipped, so it never holds back the others. Only a storage that refuses three files in a row ends the run early.
- On `disk` it refuses a folder without `.files-root`, which the server writes at start: run in a container without the volume, it would delete the rows and leave their contents where nothing finds them again.

## 9. Exporting a list as Excel or CSV

A list of a module can be sent as a file, with the filters of the list and its scope (D107): Excel (`xlsx`, `hucre` 1.4.0 streaming, D135) or CSV. In the service of the module (example `project-tasks`):

```typescript
async exportProjectTasks(projectId: string, query: ProjectTaskExportQueryDto): Promise<Download> {
  assertExportable(await this.repository.countProjectTaskExport(projectId, query)); // 400 over FILES_EXPORT_MAX_ROWS
  return spreadsheetDownload({
    format: query.format, // 'xlsx' | 'csv'
    name: 'project-tasks', // the file and the sheet
    columns: EXPORT_COLUMNS, // { header, kind, value(row), width? }
    timeZone: query.timezone,
    page: (cursor) => this.repository.findProjectTaskExportPage(projectId, query, cursor), // a cursor list (D120)
  });
}
```

The controller returns it as a `new DownloadResponse(...)` ([http-contract.md](http-contract.md) §1); the route documents `file: { contentTypes: [SPREADSHEET_CONTENT_TYPES.xlsx, SPREADSHEET_CONTENT_TYPES.csv] }` and the 400 `FILE_EXPORT_TOO_MANY_ROWS`.

- **Count first, with the same scope and filters as the pages.** Once the file is being sent, a failure can only cut the connection: too many rows, a project of somebody else and a wrong query are answered before, as JSON.
- **Written while it is sent**, a page of rows (1,000 in the example) after the client took the one before: 50,000 rows hold the server for less than 50 ms, and memory does not grow with the rows (500,000 rows: 6.6 MB of XLSX in 1.7 s, measured 2027-01-01). Each page is a query of its own, in the request context of the handler (the actor of the scope), not in one transaction: a row that changes while the file is sent may be in its old or new form.
- **A failure on the way** (the database, a column's `value()` that throws) breaks the connection off and is logged by `DownloadResponse`: the client gets a broken download, never a file that looks whole.
- **Kinds of column**: `text` is never a formula (in XLSX an inline string; in a CSV a `'` goes before `=`, `+`, `-`, `@`, a tab or a return at the start). `decimal` (R99) and `integer` are numbers while 15 significant digits hold them exactly; longer ones, which Excel would round, are text in XLSX and their exact digits in a CSV. `instant` is the wall-clock time in `timeZone` (an IANA name, `?timezone=`, default `UTC`), to the second: a spreadsheet has no zones, so the two instants of an hour that repeats when the clocks go back are written alike. A text that is exactly an error of Excel (`#N/A`) stays text. `date` and `boolean` as they are.
- **CSV** is RFC 4180 with CRLF, UTF-8 with a byte order mark (Excel needs it for anything but ASCII), a comma as separator, numbers as their exact text, times as `YYYY-MM-DD HH:mm:ss`.
- **XLSX** has the header bold, frozen and filtered. A logo, pictures, print settings and tables of Excel need the buffered writer of `hucre`, which holds the whole file in memory: only for small exports, and not offered here yet.
- `FILES_EXPORT_MAX_ROWS` (default 100,000, at most 1,048,575: one sheet of Excel under its header) is the largest export; ask for a narrower filter beyond it.
- `hucre` is pinned to one version and hidden behind `spreadsheetDownload()`: changing the library touches only `src/core/files/spreadsheet/`. Tests open its files with `read-excel-file`, another library.


## 10. Importing rows from Excel

A module can take many records at once from a workbook filled in from its template: every row is checked like a `POST` of one record, then all are stored in one transaction, or none (D122). In the service of the module (example `project-tasks`):

```typescript
const IMPORT_COLUMNS: readonly ImportColumn<keyof CreateProjectTaskDto>[] = [
  { header: 'Name', field: 'name', kind: 'text', width: 40 },
];

async importProjectTasks(projectId: string, request: Request) {
  await this.repository.countForParent(projectId); // the 404 before the file is read
  const inputs = await withReceivedWorkbook(request.body, (path) =>
    readSpreadsheetImport(path, { columns: IMPORT_COLUMNS, schema: createProjectTaskSchema, request }),
  );
  return (await this.repository.createManyForParent(projectId, inputs)).length;
}

async importTemplate(projectId: string): Promise<Download> {
  await this.repository.countForParent(projectId); // the same 404 as every route of the project
  return importTemplateDownload('project-tasks-import', IMPORT_COLUMNS); // the same columns
}

// controller: the request, for its body and its signal
import = asyncHandler(async (c) => {
  const { projectId } = getValidatedParams<ProjectTaskParentParamDto>(c);
  const count = await this.service.importProjectTasks(projectId, c.req.raw);
  return new ApiResponse({ count }, PROJECT_TASK_MESSAGES.IMPORTED, 201);
});
```

The body is the workbook itself, like an upload (D130): the route goes in `BODY_LIMITS` (`FILES_MAX_BYTES`), documents `fileBody: { contentTypes: [SPREADSHEET_CONTENT_TYPES.xlsx] }` and its 400 codes, and answers 201 with what was stored. Nothing of the workbook is kept: it is read from a temporary file that is gone afterwards, so an import needs no storage.

- **The template is made from the columns of the import**: an XLSX with their headers in the first row, bold, frozen and filtered. Filled in and sent back, it is taken as it is.
- **What is read**: the first sheet; its first row must be exactly the headers of the template, in order, and nothing after them, however many columns away (`ERR_FILE_IMPORT_HEADERS_MISMATCH`, which names them). A row of empty cells or spaces is skipped and never counts. A value in a column the template does not have is named like a wrong cell, wherever it is. At most `FILES_IMPORT_MAX_ROWS` rows (default 10,000); more is `ERR_FILE_IMPORT_TOO_MANY_ROWS`, and the header alone `ERR_FILE_IMPORT_NO_ROWS`.
- **A job reads, the server checks** (D136): the workbook is opened only in a process of its own (§11), which sends its rows and nothing else. A workbook that is damaged, protected by a password, not a workbook after all, holds a cell longer than Excel allows (32,767 characters), or takes more memory or time than the job may, is `ERR_FILE_IMPORT_UNREADABLE`. The malicious one of the plan, 294 KB that unpack into one cell of 300 MB, ends at the memory limit in about 0.4 s, and the server serves the others meanwhile.
- **Kinds of column**, the same as an export (§9), turned into what a JSON body would hold, so the schema of the DTO checks them as it checks a `POST`: `text` is trimmed, and a number or date Excel made of it becomes its text (`12345`, `2026-02-03`); `integer` a whole number; `decimal` its exact text (R99); `boolean` `TRUE`/`FALSE` in any case, or 1/0; `date` `YYYY-MM-DD`; `instant` the wall-clock time of the cell in `timeZone` (default `UTC`), refused when the clocks skip or repeat it, or ISO text with its offset. An empty cell is no value: the schema says whether the field is required.
- **A wrong row names its cell**: `ERR_FILE_IMPORT_INVALID_ROWS`, a 400 whose `details` hold the cell as Excel shows it (`field: 'B3'`) and the header in the message, the cells of a row in their order, at most 100 (D96). Nothing is stored. A cell that is wrong for its kind is named once, not again by the schema.
- **What the job may send** grows with the rows: 256 bytes a cell on average, at least 32 MB in all, and one row at most what its cells can hold. A larger `FILES_IMPORT_MAX_ROWS` therefore lets one import take more memory of the server, where every row is checked and held until it is stored.
- **A client that leaves** while its workbook is read, after it arrived whole, ends the job: `ERR_FILE_CLIENT_GONE`, as for a PDF (§12), which nobody receives and which is logged; nothing is stored. One that leaves during its upload is `ERR_FILE_UPLOAD_INCOMPLETE` (§5).
- **Who may import** is the permission of creating one record (`create`), under the scope of the parent (D107): a project that is not the caller's is a 404 before the body is read.

## 11. Heavy work in a process of its own

What reads a file somebody sent, or holds the server for long, runs in a process of its own (D136): `jobRunner` in `src/core/files/job/`. An export (§9) and the images of an upload (§5) stay in the server, because they hold it for milliseconds only.

```typescript
await jobRunner.run({
  job: 'read-xlsx', // an entry of JOBS in job/jobs.ts
  args: [path, String(maxRows), String(maxCells)], // text only; the job reads what the server wrote for it
  maxOutputBytes: 32 * 1024 * 1024,
  maxLineBytes: 256 * 1024, // one message; longer is killed before the server parses it
  signal, // of the request: a client that goes away ends its job
  onMessage: (message) => take(message), // each line of JSON of the job, in order; a throw ends it
});
```

- **One process per job**, `bun src/core/files/job/job-child.ts <job> <args…>`, started in some 15 to 30 ms. It is **given no environment variable**, so no secret and no connection to the database. It is no sandbox, though: it runs as the same user as the server, so code that breaks a parser inside it can read what that user can (the environment of the server through `/proc/<its parent>/environ`, the files of the project). What holds it is the empty folder, the limits below, and that what it sends is checked by the server. It starts in an empty folder of its own (0700, removed after it, or by the job itself when its server dies) with `--no-env-file`, because Bun reads `bunfig.toml` and `.env` from its working folder even without variables: one planted in a shared `/tmp` would run code in every job. It sends messages, one line of JSON each, on its stdout. It needs the sources next to the server, as the image has them; `bun run build` alone is no server for it (every job is then a crash, logged as `The entry of a job is missing`).
- **Limits** (`FILES_JOB_*`): `FILES_JOB_CONCURRENCY` at once (default 2) and `FILES_JOB_QUEUE_LENGTH` waiting (20); the next one is a 503 `ERR_FILE_JOBS_BUSY` with `Retry-After`. A job is killed (`SIGKILL`) after `FILES_JOB_TIMEOUT_SECONDS` (30), above `FILES_JOB_MAX_MEMORY_MB` of resident memory (256), and when it writes more than `maxOutputBytes`. Each may take that memory, so the server needs `FILES_JOB_CONCURRENCY` × `FILES_JOB_MAX_MEMORY_MB` beside its own.
- **The memory is read from Linux every 25 ms** (`/proc/<pid>/status`), Alpine included. A peak between two reads can pass it (measured up to 290 MB of 256 MB), so the container needs a memory limit of its own too. On macOS and Windows there is no such file: the server says so once in the log, and the other limits still hold.
- **The request waits for it** when it has a body: once that has arrived, Bun's 10 silent seconds no longer end it (measured on Bun 1.5.0: answered after 25 s), so an import waits as long as the runner allows, while a client silent in the middle of its upload is still cut. A request without a body (a `GET`, an empty `POST`) is cut after 10 s: a handler that runs a job from one wraps it in `withoutIdleLimit(c, …)`, which lifts the limit while the job is in line or at work and gives it back for the answer (`server.timeout()` of Bun's server, Hono's `c.env`; Bun checks it every 4 s or so). It gives back Bun's default of 10 s: a server started with another `idleTimeout` changes the constant beside it.
- **No job outlives its request or its server**: a client that goes away ends its job (and leaves the line), the shutdown kills every running one (D85, `stopAll()` in `src/index.ts`), and a job whose server is killed ends by itself, because the server holds its stdin open and never writes to it. It notices once its own event loop turns, so a job that computes for long without waiting ends only then (measured: 1.6 s for the malicious workbook); its memory is then no longer watched, which is one more reason for a limit on the container.
- **A message is parsed on the event loop of the server**, so `maxLineBytes` keeps one short: a line of 30 MB holds the server for some 170 ms.
- **How it ended** is a `JobFailure` with its `reason`: `memory`, `time` and `output` are logged as a warning with the job, its time and its peak memory; `crashed` (the job threw, exited with another code, or wrote anything but JSON) as an error with the end of its stderr (`Job ended with an error`, or `Job wrote something other than a line of JSON`). The caller turns them into its answer: the import into the 400 of §10, a crash into a 500. `abandoned` and `stopped` are logged as info. A job that ends well without its last message (the import wants `{ end: true }`) counts as a crash too: rows may be missing.
- **A new job** is a function `(args, emit) => Promise<void>` in a file that imports nothing of the server (no configuration, no database: they are not there in its process), with its entry in `JOBS`. What it refuses to do is a message, not a throw, so that the server can tell a bad file from a broken job.

## 12. Making a PDF

A module can answer a record as a PDF, laid out by `pdfmake` 0.3.16 (D137) in a job of its own (§11), so the server keeps serving while it is made. In the service of the module (example `orders`, `GET /orders/:id/pdf`):

```typescript
async orderPdf(id: string, query: OrderPdfQueryDto, request: Request): Promise<Download> {
  const order = await this.getOrderById(id); // the 404 before any job starts
  const items = await this.items.findAllForParent(id);
  return pdfDownload(orderPdfDefinition(order, items, query.timezone), {
    name: `order-${order.code}`, // `.pdf` is added
    request, // a client that goes away ends the job
  });
}

// controller: a GET that waits for a job, without Bun's idle limit while it does
pdf = asyncHandler(async (c) => {
  const { id } = getValidatedParams<UuidParamDto>(c);
  const query = getValidatedQuery<OrderPdfQueryDto>(c);
  return new DownloadResponse(
    await withoutIdleLimit(c, () => this.service.orderPdf(id, query, c.req.raw)),
  );
});
```

The route documents `response: { file: { contentTypes: [PDF_CONTENT_TYPE] } }` and its errors: `ERR_FILE_PDF_TOO_LARGE` and `ERR_FILE_CLIENT_GONE` (400, a client that left before the PDF was made), `ERR_FILE_JOBS_BUSY` (503). It is read with the permission of reading the record, under its scope (D107).

- **The definition is pdfmake's own, as data** (`PdfDefinition`): `content`, `styles`, `defaultStyle`, page size, orientation and margins, `info`, `language`. It travels to the job as JSON in a file of the server's own (a folder of mode 0700, removed afterwards), so a function in it is dropped on the way. A table repeats its first `headerRows` on every page it runs over. `header` and `footer` are one line each, in which `{page}` and `{pages}` stand for the number of the page and how many there are.
- **One font, Roboto**, as the locked version of `pdfmake` brings it (`node_modules/pdfmake/fonts/Roboto/`, in the image too), never downloaded: Latin, Greek, Cyrillic and Vietnamese, regular, bold, italic. Another script (Arabic, CJK) needs a font of its own next to these, in the same list (`write-pdf-job.ts`).
- **It opens no file and no address** of the definition: pdfmake's access policies allow its fonts alone, so an image, an attachment, an embedded file or an image inside an SVG that points to a path, a `file:` URL or an address is refused, not followed, and nothing is fetched. Those policies check text only and let every `data:` URL through, and pdfkit opens what else it is handed (a number as a file descriptor, a `data:` URL that is not its base64 as a path). So while it lays out, the job replaces the readers of `node:fs` that pdfmake and pdfkit use (`readFileSync`, `statSync`, `open`, `createReadStream`, … and `fs.promises`) and `fetch` with ones that open its fonts and pdfkit's own data (`node_modules/pdfkit/js/data/`, the colour profile of PDF/A) and nothing else, whatever the definition names; they are put back afterwards. The empty working folder of the job is the guard behind that. An image goes in as a base64 `data:` URL. Data of a record goes in as text, never as the source of an image. Such a definition is a mistake of the code: a 500, logged as `PDF definition points to a file or an address: refused` with what was refused. A definition pdfmake cannot lay out (an unknown font, a broken table) is a 500 too, logged as `PDF definition refused by pdfmake`.
- **Made whole before the answer starts**: the job sends the PDF in pieces of 48 KB (base64, one line of JSON each), the server joins them in memory and then sends the file (`inline` when asked, `attachment` by default). A failure is therefore still an answer of its own, and the size is bounded: 20 MB by default (`maxBytes`, counted on the bytes as they arrive; the job ends there). Memory, time or size beyond the limits of a job is `ERR_FILE_PDF_TOO_LARGE`, a 400 like the import's, although the client cannot change the record: a project whose documents may pass those limits raises `FILES_JOB_*` or `maxBytes`, or splits the document. A full line is `ERR_FILE_JOBS_BUSY` with `Retry-After`.
- **The definition waits in a temporary folder** (`pdf-…`, mode 0700, its file 0600) while the job is in line or at work, and it holds the data of the record. A server killed meanwhile leaves it behind, and so can a shutdown that kills a running job after `SHUTDOWN_TIMEOUT_SECONDS`, since the server exits before the request ends: delete `pdf-*` in the temporary folder once no server runs, as the `upload-*` of §5.
- **Measured** (cloud computer, Linux, Bun 1.5.0; from the call to the last byte, the start of the job included): one row 0.16 s (the job loads pdfmake and its fonts), 1,000 rows 0.3 s and 114 KB, 4,000 rows 0.6 s, 10,000 rows 1.3 s and 1 MB. The server was held 6 ms at most meanwhile; a test holds it to less than 50 ms for 4,000 rows.
- **Tests read the text back** with another library (`unpdf`, Mozilla's pdf.js; `test/helpers/pdf-text.ts`), page by page, not only the size of the file.
