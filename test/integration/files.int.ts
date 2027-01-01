import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { and, eq, inArray } from 'drizzle-orm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileStorage, newStorageKey } from '../../src/core/files';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/core/security/jwt';
import { db, sqlClient } from '../../src/database/connection';
import { countUnusedFiles, purgeUnusedFiles } from '../../src/database/files/purge-files';
import { files, recordChanges } from '../../src/database/schema';
import { FilesRepository } from '../../src/database/files/files.repository';
import { isUniqueViolation } from '../../src/database';
import { hasSqlState } from '../../src/database/unique-violation';
import { FilesService } from '../../src/modules/files/files.service';
import { UsersRepository } from '../../src/modules/users/users.repository';
import { nowInstant } from '../../src/utils/datetime.util';
import { describeFileStorage, LONGEST_NAMES } from '../helpers/file-storage-contract';
import { asActor, rejectionOf, runProcess, unique } from '../helpers/integration';
import { killedUpload } from '../helpers/killed-upload';
import { inPieces, samplePdf } from '../helpers/sample-files';
import { asUser } from '../helpers/signed-in';
import { ownUploadFolder } from '../helpers/upload-folder';

/**
 * The files feature on real services: both storages under one contract (D129), and the rows of two
 * users (D107, D131), also of uploads that broke off (D140). And migration 0017, which marks the
 * files that were stored before it. The S3 part needs a server: docs/standards/testing.md §7.
 */

const folder = mkdtempSync(join(tmpdir(), 'files-int-'));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

describeFileStorage('disk', () => createFileStorage({ storage: 'disk', path: folder }));

const s3 = {
  endpoint: process.env.TEST_S3_ENDPOINT ?? '',
  region: 'us-east-1',
  accessKeyId: process.env.TEST_S3_ACCESS_KEY_ID ?? '',
  secretAccessKey: process.env.TEST_S3_SECRET_ACCESS_KEY ?? '',
};
const bucket = unique('int-test');

/**
 * Creates or removes the bucket of this run: Bun's client has no call for it, but with the bucket
 * expected in the host name, the first part of the path is the bucket.
 */
const requestBucket = (method: 'PUT' | 'DELETE'): Promise<Response> =>
  fetch(new Bun.S3Client({ ...s3, virtualHostedStyle: true }).presign(bucket, { method }), {
    method,
  });

const S3_SUITE = 's3 (skipped without TEST_S3_ENDPOINT: docs/standards/testing.md §7)';
describe.skipIf(s3.endpoint === '')(S3_SUITE, () => {
  const settings = { storage: 's3', ...s3, bucket, timeoutMs: 10_000 } as const;

  beforeAll(async () => {
    const created = await requestBucket('PUT');
    expect([created.status, await created.text()]).toEqual([200, '']);
  });
  afterAll(async () => {
    const client = new Bun.S3Client({ ...s3, bucket });
    const { contents = [] } = await client.list();
    for (const { key } of contents) await client.delete(key);
    expect((await requestBucket('DELETE')).status).toBe(204);
  });

  describeFileStorage('S3Storage', () => createFileStorage(settings));

  it('answers a link itself, with the type and the name, and refuses a changed one', async () => {
    const storage = createFileStorage(settings);
    const source = join(folder, 'linked');
    await Bun.write(source, 'content');
    const file = {
      storageKey: newStorageKey(),
      originalName: 'laporan "akhir" é.pdf',
      contentType: 'application/pdf',
    };
    await storage.save(file.storageKey, source, file.contentType);
    const { url } = await storage.link(file, 'inline', { seconds: 60 });

    const opened = await fetch(url);
    expect([opened.status, await opened.text()]).toEqual([200, 'content']);
    expect(opened.headers.get('Content-Type')).toBe('application/pdf');
    expect(opened.headers.get('Content-Disposition')).toBe(
      `inline; filename="laporan _akhir_ _.pdf"; filename*=UTF-8''laporan%20%22akhir%22%20%C3%A9.pdf`,
    );
    const other = new URL(url);
    other.pathname = other.pathname.replace(/.$/, (last) => (last === 'a' ? 'b' : 'a'));
    expect((await fetch(other)).status).toBe(403);
    const saved = new URL(url);
    saved.searchParams.set('response-content-type', 'text/html');
    expect((await fetch(saved)).status).toBe(403);
  });

  it.each(LONGEST_NAMES)('answers a link with the longest name, all %s', async (_letter, name) => {
    const storage = createFileStorage(settings);
    const source = join(folder, 'long-name');
    await Bun.write(source, 'content');
    const storageKey = newStorageKey();
    await storage.save(storageKey, source, 'application/pdf');
    const file = { storageKey, originalName: name, contentType: 'application/pdf' };

    const opened = await fetch((await storage.link(file, 'attachment')).url);
    expect([opened.status, await opened.text()]).toEqual([200, 'content']);
    expect(opened.headers.get('Content-Disposition')).toEndWith(
      `filename*=UTF-8''${encodeURIComponent(name)}`,
    );
  });

  it('keeps the type it was given', async () => {
    const source = join(folder, 'typed');
    await Bun.write(source, 'content');
    const key = newStorageKey();
    await createFileStorage(settings).save(key, source, 'application/pdf');
    expect((await new Bun.S3Client({ ...s3, bucket }).stat(key)).type).toBe('application/pdf');
  });

  it('verify() finds a wrong key and a missing bucket, each with its reason', async () => {
    const wrongKey = createFileStorage({ ...settings, secretAccessKey: 'wrong' });
    expect(await rejectionOf(wrongKey.verify())).toMatchObject({ code: 'SignatureDoesNotMatch' });
    const noBucket = createFileStorage({ ...settings, bucket: `${bucket}-none` });
    expect(await rejectionOf(noBucket.verify())).toMatchObject({ code: 'NoSuchBucket' });
  });
});

/** The id of a new user who may upload files. */
const newUser = async (): Promise<string> => {
  const user = await asActor(() =>
    new UsersRepository().create({
      email: `${unique('files')}@example.com`,
      fullName: 'File Owner',
      passwordHash: 'not-a-real-hash',
    }),
  );
  return user.id;
};

describe('files belong to the user who uploaded them (D107)', () => {
  const repository = new FilesRepository();
  const upload = (overrides: { storageKey?: string; sizeBytes?: number } = {}) => ({
    storageKey: newStorageKey(),
    originalName: 'laporan "akhir".pdf',
    contentType: 'application/pdf',
    sizeBytes: 5_000_000_000,
    sha256: 'a'.repeat(64),
    ...overrides,
  });

  it('another user finds nothing to read, attach or delete', async () => {
    const [ada, bob] = [await newUser(), await newUser()];
    const file = await asUser(ada, () => repository.create(upload()));
    // Without the mark nobody would find it, whoever asks.
    expect((await asUser(ada, () => repository.markStored(file.id)))?.storedAt).not.toBeNull();
    // Larger than an integer column holds.
    expect(file).toMatchObject({ ownerId: ada, attachedAt: null, sizeBytes: 5_000_000_000 });

    await asUser(bob, async () => {
      expect(await repository.findById(file.id)).toBeNull();
      expect(await repository.updateById(file.id, { attachedAt: nowInstant() })).toBeNull();
      expect(await repository.markStored(file.id)).toBeNull();
      expect(await repository.attach(file.id)).toEqual({ refused: 'not_found' });
      expect(await repository.softDeleteById(file.id)).toBeFalsy();
      expect((await repository.findPage({ page: 1, perPage: 10 })).length).toBe(0);
    });
    expect(await asUser(ada, () => repository.findById(file.id))).toMatchObject({
      attachedAt: null,
      deletedAt: null,
    });
  });

  it('two rows never name the same content, not even after a delete', async () => {
    const ada = await newUser();
    const input = upload();
    const first = await asUser(ada, () => repository.create(input));
    await asUser(ada, () => repository.softDeleteById(first.id));
    const error = await rejectionOf(asUser(ada, () => repository.create(input)));
    expect(isUniqueViolation(error, 'files_storage_key_uq')).toBe(true);
  });

  it('the database refuses a negative size', async () => {
    const ada = await newUser();
    const error = await rejectionOf(
      asUser(ada, () => repository.create(upload({ sizeBytes: -1 }))),
    );
    expect(hasSqlState(error, '23514')).toBe(true);
  });
});

describe('purging uploads no record uses (bun run files:purge, D139)', () => {
  const later = nowInstant().add({ hours: 48 });
  const storage = createFileStorage({ storage: 'disk', path: join(folder, 'purge') });
  const upload = (owner: string) =>
    asUser(owner, () =>
      new FilesService(undefined, storage).upload('a.pdf', inPieces(samplePdf())),
    );
  const attach = (owner: string, id: string) =>
    asUser(owner, () => new FilesRepository().attach(id));
  const rowsOf = (ids: string[]) => db.select().from(files).where(inArray(files.id, ids));

  it('deletes rows and contents of old unused uploads, of everybody, and records it', async () => {
    const [ada, bob] = [await newUser(), await newUser()];
    const [unused, used, bobs] = [await upload(ada), await upload(ada), await upload(bob)];
    await attach(ada, used.id);

    // Nothing is old enough yet.
    await purgeUnusedFiles(storage, 1);
    expect(await rowsOf([unused.id, used.id, bobs.id])).toHaveLength(3);

    const count = await countUnusedFiles(24, { now: later });
    expect(await purgeUnusedFiles(storage, 24, { now: later })).toBe(count);
    expect((await rowsOf([unused.id, used.id, bobs.id])).map(({ id }) => id)).toEqual([used.id]);
    expect(await storage.open(unused.storageKey)).toBeUndefined();
    expect(await storage.open(bobs.storageKey)).toBeUndefined();
    expect((await storage.open(used.storageKey))?.size).toBe(samplePdf().length);
    const trail = await db
      .select()
      .from(recordChanges)
      .where(and(eq(recordChanges.recordId, unused.id), eq(recordChanges.action, 'DELETE')));
    expect(trail).toHaveLength(1);
    expect(await purgeUnusedFiles(storage, 24, { now: later })).toBe(0);
  });

  it('beside records that take files, and beside itself: used with its content, or gone with it', async () => {
    const owner = await newUser();
    const uploads = await Promise.all(Array.from({ length: 40 }, () => upload(owner)));
    const [first, second, ...taken] = await Promise.all([
      purgeUnusedFiles(storage, 24, { now: later }),
      purgeUnusedFiles(storage, 24, { now: later }),
      ...uploads.map(async ({ id }, index) => {
        await Bun.sleep(index % 10);
        return attach(owner, id);
      }),
    ]);
    const left = new Set((await rowsOf(uploads.map(({ id }) => id))).map(({ id }) => id));
    for (const [index, { id, storageKey }] of uploads.entries()) {
      const used = 'file' in (taken[index] ?? {});
      expect([used, left.has(id), (await storage.open(storageKey)) !== undefined]).toEqual([
        used,
        used,
        used,
      ]);
    }
    expect(first + second).toBe(uploads.length - left.size);
  });

  it('the command deletes without a question where nobody can answer, and refuses a wrong age', async () => {
    const run = (args: string[], env: Record<string, string> = {}) =>
      runProcess(['bun', 'scripts/purge-files.ts', ...args], {
        FILES_STORAGE: 'disk',
        FILES_DISK_PATH: join(folder, 'purge'),
        ...env,
      });
    const { id, storageKey } = await upload(await newUser());
    await db
      .update(files)
      .set({ createdAt: nowInstant().subtract({ hours: 48 }) })
      .where(eq(files.id, id));

    const [wrong, off, noVolume] = await Promise.all([
      run(['--hours', '0']),
      run([], { FILES_STORAGE: '', NODE_ENV: 'production' }),
      // A container started without the volume of the server sees an empty folder.
      run([], { FILES_DISK_PATH: join(folder, 'not-the-volume') }),
    ]);
    expect([wrong.exitCode, off.exitCode, noVolume.exitCode].map((code) => code === 0)).toEqual([
      false,
      false,
      false,
    ]);
    expect(wrong.stderr).toContain('--hours must be a whole number');
    expect(noVolume.stderr).toContain('has no .files-root');
    expect(await rowsOf([id])).toHaveLength(1);

    // The server marks its folder at start.
    await storage.verify();
    const done = await run([]);
    expect([done.exitCode, done.stderr]).toEqual([0, '']);
    expect(done.stdout).toMatch(/Deleted \d+ file\(s\) uploaded more than 24 hour\(s\) ago/);
    expect(await rowsOf([id])).toEqual([]);
    expect(await storage.open(storageKey)).toBeUndefined();
  });

  describe('an upload that broke off while its content was stored (D140)', () => {
    const unfinishedOf = async (owner: string) => {
      const rows = await db.select().from(files).where(eq(files.ownerId, owner));
      expect(rows).toHaveLength(1);
      return rows[0];
    };

    const expectPurged = async (owner: string): Promise<void> => {
      const { id, storageKey, storedAt } = await unfinishedOf(owner);
      expect(storedAt).toBeNull();
      expect((await storage.open(storageKey))?.size).toBe(samplePdf().length);
      await asUser(owner, async () => {
        const repository = new FilesRepository();
        expect(await repository.findById(id)).toBeNull();
        expect(await repository.count()).toBe(0);
        expect(await repository.attach(id)).toEqual({ refused: 'not_found' });
      });

      // It may still be running.
      await purgeUnusedFiles(storage, 1);
      expect(await rowsOf([id])).toHaveLength(1);

      await purgeUnusedFiles(storage, 24, { now: later });
      expect(await rowsOf([id])).toEqual([]);
      expect(await storage.open(storageKey)).toBeUndefined();
    };

    it('a storage that finishes after its time limit: the row leads the purge to the content', async () => {
      const owner = await newUser();
      const late = createFileStorage({ storage: 'disk', path: join(folder, 'purge') });
      const save = late.save.bind(late);
      late.save = async (...args) => {
        await save(...args);
        throw new Error('too late');
      };
      const service = new FilesService(undefined, late);
      const error = await rejectionOf(
        asUser(owner, () => service.upload('late.pdf', inPieces(samplePdf()))),
      );
      expect(String(error)).toContain('too late');
      await expectPurged(owner);
    });

    it('a server that is killed after the content was stored: the same', async () => {
      const owner = await newUser();
      expect((await killedUpload(owner, join(folder, 'purge'), 'after')).exitCode).toBe(137);
      await expectPurged(owner);
    });

    it('a server that is killed while the content is written: what there is of it goes too', async () => {
      const owner = await newUser();
      expect((await killedUpload(owner, join(folder, 'purge'), 'during')).exitCode).toBe(137);
      const { id, storageKey, storedAt } = await unfinishedOf(owner);
      expect(storedAt).toBeNull();
      expect(await storage.open(storageKey)).toBeUndefined();

      const month = join(folder, 'purge', storageKey, '..');
      const left = () =>
        readdirSync(month).filter((name) => storageKey.endsWith(name.slice(0, 36)));
      expect(left()).toHaveLength(1);
      await purgeUnusedFiles(storage, 24, { now: later });
      expect(await rowsOf([id])).toEqual([]);
      expect(left()).toEqual([]);
    });

    it('a purge that comes while the content is still being stored takes that content too', async () => {
      const owner = await newUser();
      const slow = createFileStorage({ storage: 'disk', path: join(folder, 'purge') });
      const save = slow.save.bind(slow);
      let key = '';
      slow.save = async (...args) => {
        key = args[0];
        await purgeUnusedFiles(storage, 24, { now: later });
        await save(...args);
      };
      const error = await rejectionOf(
        asUser(owner, () =>
          new FilesService(undefined, slow).upload('slow.pdf', inPieces(samplePdf())),
        ),
      );
      expect(error).toMatchObject({ statusCode: 503 });
      expect(await db.select().from(files).where(eq(files.ownerId, owner))).toEqual([]);
      expect(key).not.toBe('');
      expect(await storage.open(key)).toBeUndefined();
    });
  });

  it('a content that cannot be deleted keeps its row for the next run', async () => {
    const { id } = await upload(await newUser());
    const broken = { delete: () => Promise.reject(new Error('down')) };
    expect(await rejectionOf(purgeUnusedFiles(broken, 24, { now: later }))).toBeInstanceOf(Error);
    expect(await rowsOf([id])).toHaveLength(1);
    await purgeUnusedFiles(storage, 24, { now: later });
    expect(await rowsOf([id])).toEqual([]);
  });

  it('a purge that fails once the content is gone: no record can take the file any more', async () => {
    const owner = await newUser();
    const { id, storageKey } = await upload(owner);
    const cut = {
      delete: async (key: string) => {
        await storage.delete(key);
        throw new Error('the connection to the database is gone');
      },
    };
    expect(await rejectionOf(purgeUnusedFiles(cut, 24, { now: later }))).toBeInstanceOf(Error);
    expect(await storage.open(storageKey)).toBeUndefined();
    expect(await rowsOf([id])).toMatchObject([{ storedAt: null }]);
    expect(await attach(owner, id)).toEqual({ refused: 'not_found' });

    await purgeUnusedFiles(storage, 24, { now: later });
    expect(await rowsOf([id])).toEqual([]);
    const trail = await db.select().from(recordChanges).where(eq(recordChanges.recordId, id));
    // The marks of the upload and of the withdrawal, and the end: a second run adds none.
    expect(trail.map(({ action }) => action).sort()).toEqual(['DELETE', 'UPDATE', 'UPDATE']);
  });
});

describe('an upload that breaks off (D130)', () => {
  const temporary = ownUploadFolder();
  // A client that goes away is only seen on a real connection.
  const app = createApp({
    permissionLookup: () => Promise.resolve({ superAdmin: true, permissions: [] }),
  });
  let server: ReturnType<typeof Bun.serve>;
  let head = '';
  const answered: number[] = [];

  beforeAll(async () => {
    const user = await asActor(() =>
      new UsersRepository().create({
        email: `${unique('cut')}@example.com`,
        fullName: 'Uploader',
        passwordHash: 'not-a-real-hash',
      }),
    );
    const { token } = await signAccessToken({ userId: user.id });
    head = `POST /api/v1/files?file_name=cut.pdf HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${token}\r\n`;
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: async (request) => {
        const response = await app.fetch(request);
        answered.push(response.status);
        return response;
      },
    });
  });
  afterAll(() => server.stop(true));

  it.each([
    ['with a declared length', 'Content-Length: 1000000', (part: string) => part],
    [
      'without one',
      'Transfer-Encoding: chunked',
      (part: string) => `${part.length.toString(16)}\r\n${part}\r\n`,
    ],
  ])('%s leaves no row and no temporary file', async (_title, header, framed) => {
    const rows = await db.$count(files);
    const answers = answered.length;

    // What arrived is a PDF by itself: only the end of the connection says that something is missing.
    const socket = connect(server.port ?? 0, '127.0.0.1');
    socket.on('error', () => undefined);
    socket.write(`${head}${header}\r\n\r\n${framed(`%PDF-1.7\n${'x'.repeat(5000)}`)}`);
    for (let wait = 0; wait < 100 && temporary().length === 0; wait += 1) await Bun.sleep(20);
    expect(temporary()).toHaveLength(1);
    socket.destroy();
    for (let wait = 0; wait < 100 && answered.length === answers; wait += 1) await Bun.sleep(20);

    expect(answered.at(-1)).toBe(400);
    expect(temporary()).toEqual([]);
    expect(await db.$count(files)).toBe(rows);
  });
});

const MIGRATION = 'drizzle/0017_files_stored_at.sql';

class Rollback extends Error {}

// The boilerplate's history: `bun run setup` regenerates the migrations from scratch.
describe.skipIf(!existsSync(MIGRATION))('migration 0017: files from before the mark (D140)', () => {
  it('are stored, since the time their row was written: a purge or a read misses none', async () => {
    const owner = await newUser();
    const id = Bun.randomUUIDv7();
    let stored: unknown[] = [];
    const error = await rejectionOf(
      sqlClient.begin(async (sql) => {
        await sql.unsafe('alter table files drop column stored_at');
        await sql`
          insert into files (id, storage_key, original_name, content_type, size_bytes, sha256,
            created_at, created_by, updated_by, owner_id)
          values (${id}, ${newStorageKey()}, 'old.pdf', 'application/pdf', 7, ${'a'.repeat(64)},
            '2026-12-28T03:00:00Z', 'system', 'system', ${owner})`;
        for (const statement of readFileSync(MIGRATION, 'utf-8').split(
          '--> statement-breakpoint',
        )) {
          await sql.unsafe(statement);
        }
        // `updated_at` is the time of the insert: the migration is no change by anybody.
        stored = [
          ...(await sql`
            select stored_at = created_at as stored, updated_at = now() as untouched
            from files where id = ${id}`),
        ];
        throw new Rollback();
      }),
    );
    if (!(error instanceof Rollback)) throw error;
    expect(stored).toEqual([{ stored: true, untouched: true }]);
  });
});

describe('the server and its storage', () => {
  const freePort = async (): Promise<string> => {
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const port = String(probe.port);
    await probe.stop(true);
    return port;
  };

  /** Starts `src/index.ts` as in production, waits for `text` in its log, then stops it. */
  const startUntil = async (text: string, env: Record<string, string>) => {
    const child = Bun.spawn(['bun', 'src/index.ts'], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        LOG_LEVEL: 'info',
        PORT: await freePort(),
        JWT_SECRET: 'only-for-this-test-'.repeat(3),
        ...env,
      },
      stdout: 'pipe',
      stderr: 'inherit',
      timeout: 15_000,
    });
    let log = '';
    let stopped = false;
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      log += chunk;
      if (!stopped && log.includes(text) && log.includes('server started successfully')) {
        stopped = true;
        child.kill('SIGTERM');
      }
    }
    return {
      exitCode: await child.exited,
      line: log.split('\n').find((one) => one.includes(text)),
    };
  };

  it('starts in production without any FILES_* setting, and says that files are off (D127, D128)', async () => {
    const { exitCode, line } = await startUntil('Files cannot be stored', {
      FILES_STORAGE: '',
      FILES_DISK_PATH: '',
    });
    expect(exitCode).toBe(0);
    expect(JSON.parse(line ?? '{}')).toMatchObject({
      level: 40,
      storage: 'none',
      err: 'FILES_STORAGE is not set',
    });
  });

  it('is ready with a folder', async () => {
    const { exitCode, line } = await startUntil('File storage is ready', {
      FILES_STORAGE: 'disk',
      FILES_DISK_PATH: join(folder, 'server'),
    });
    expect(exitCode).toBe(0);
    expect(JSON.parse(line ?? '{}')).toMatchObject({ level: 30, storage: 'disk' });
  });
});
