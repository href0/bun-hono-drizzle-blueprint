import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileStorage, newStorageKey } from '../../src/core/files';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/core/security/jwt';
import { db } from '../../src/database/connection';
import { files } from '../../src/database/schema';
import { FilesRepository } from '../../src/database/files/files.repository';
import { isUniqueViolation } from '../../src/database';
import { hasSqlState } from '../../src/database/unique-violation';
import { UsersRepository } from '../../src/modules/users/users.repository';
import { nowInstant } from '../../src/utils/datetime.util';
import { describeFileStorage } from '../helpers/file-storage-contract';
import { asActor, rejectionOf, unique } from '../helpers/integration';
import { asUser } from '../helpers/signed-in';

/**
 * The files feature on real services: both storages under one contract (D129), and the rows of two
 * users (D107, D131). The S3 part needs a server: docs/standards/testing.md §7.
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

describe('files belong to the user who uploaded them (D107)', () => {
  const repository = new FilesRepository();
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
    // Larger than an integer column holds.
    expect(file).toMatchObject({ ownerId: ada, attachedAt: null, sizeBytes: 5_000_000_000 });

    await asUser(bob, async () => {
      expect(await repository.findById(file.id)).toBeNull();
      expect(await repository.updateById(file.id, { attachedAt: nowInstant() })).toBeNull();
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

describe('an upload that breaks off (D130)', () => {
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
    const temporary = (): string[] => readdirSync(tmpdir()).filter((name) => /^upload-/.test(name));
    const before = temporary();
    const rows = await db.$count(files);
    const answers = answered.length;

    // What arrived is a PDF by itself: only the end of the connection says that something is missing.
    const socket = connect(server.port ?? 0, '127.0.0.1');
    socket.on('error', () => undefined);
    socket.write(`${head}${header}\r\n\r\n${framed(`%PDF-1.7\n${'x'.repeat(5000)}`)}`);
    for (let wait = 0; wait < 100 && temporary().length === before.length; wait += 1) {
      await Bun.sleep(20);
    }
    expect(temporary().length).toBe(before.length + 1);
    socket.destroy();
    for (let wait = 0; wait < 100 && answered.length === answers; wait += 1) await Bun.sleep(20);

    expect(answered.at(-1)).toBe(400);
    expect(temporary()).toEqual(before);
    expect(await db.$count(files)).toBe(rows);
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
