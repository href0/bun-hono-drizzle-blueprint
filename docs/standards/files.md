# Files

Read this file when: storing or reading the content of a file, attaching a file to a record, or configuring where files are kept.

---

Files are an optional feature (D128): `bun run setup --no-files` removes it, `bun run feature:enable files` brings it back ([project-setup.md](project-setup.md) §4). Nothing else in `src/core` or `src/database` imports it (R101).

| Part | Where |
|---|---|
| The content, under a key | `FileStorage`, `src/core/files/` (§1) |
| What is known about it: owner, name, type, size, checksum | the table `files`, `FilesRepository` in `src/database/files/` (§2) |
| Where contents are kept | `FILES_*`, `src/config/files.config.ts` (§3) |

## 1. Storage

```typescript
import { fileStorage, newStorageKey } from '../../core/files';

const storageKey = newStorageKey(); // 2026/12/<uuid>
await fileStorage.save(storageKey, temporaryPath, 'application/pdf'); // the caller removes temporaryPath
const stored = await fileStorage.open(storageKey); // { size, stream() } | undefined
await fileStorage.delete(storageKey); // nothing there is no error
```

- **The key is made by `newStorageKey()`**, never from a name a client sent. Every method refuses any other key before the storage sees it, so `../../etc/passwd` never becomes a path (R101).
- **All or nothing**: until the whole content is stored, `open()` finds nothing.
- **A failure is one 503** (`ERR_FILE_STORAGE_UNAVAILABLE`); the reason is in the log only. A storage that fails while `stream()` is read breaks the stream off with the same error: once an answer has begun, its status can no longer change. List the code in the `errors` of a route that uses the storage.
- **The storage is not part of the transaction.** Store the content first, then the row; when the row fails, delete the content. The other way round, a row can name a content that does not exist.
- A test passes a storage of its own (`createFileStorage({ storage: 'disk', path })` on a temporary folder); the hermetic preload keeps the default one outside the project.
- **Another kind of storage** extends `FileStorage` (`write`, `read`, `remove`, `verify`), gets a case in `createFileStorage()`, and passes `describeFileStorage()` (`test/helpers/file-storage-contract.ts`), the one set of tests for every kind.

## 2. The row

- `FilesRepository` sees the uploads of the signed-in user only (R98): another user's file is a 404.
- A row is one content that never changes. A new content is a new file; `storage_key` is unique for good.
- `content_type` is what the content was found to be, `original_name` only a text to show: never a path, never trusted.
- `attached_at` is empty until a record takes the file as its own (D131). Who may read an attached file follows from that record, not from the row here.

## 3. Configuration

| `FILES_STORAGE` | Contents are in | Needs |
|---|---|---|
| empty | `storage/` in the project; in production nowhere: files are switched off, the server starts and warns | nothing |
| `disk` | the folder `FILES_DISK_PATH` | in production an absolute path on a volume, and one server only |
| `s3` | a bucket of Amazon S3 or a compatible service | the bucket, created before and private; `FILES_S3_BUCKET`, `FILES_S3_ACCESS_KEY_ID`, `FILES_S3_SECRET_ACCESS_KEY`; `FILES_S3_ENDPOINT` for a service that is not Amazon |

- At startup the server stores and removes a small content (with a key that may not delete, one stays behind at every start), then logs `File storage is ready`, or a warning with the reason. It starts either way.
- Bun's S3 client has no time limit; `FILES_S3_TIMEOUT_MS` is ours: for a whole request, and while reading for each piece. After it the request fails, while Bun may still finish the upload: a content nobody knows of can stay behind.
- A server that is killed while it stores on the disk leaves a `*.part` file next to the contents. Nothing reads it; it can be deleted.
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
