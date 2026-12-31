import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LONGEST_NAMES } from '../../../../test/helpers/file-storage-contract';
import { startFakeS3, type FakeS3 } from '../../../../test/helpers/s3-server';
import { logger } from '../../logger';
import { S3Storage } from './s3-storage';
import { newStorageKey } from './storage-key';

/** Signatures, multipart uploads and the errors of a real server: test/integration/files.int.ts. */
describe('S3Storage (Unit)', () => {
  let server: FakeS3;
  const folder = mkdtempSync(join(tmpdir(), 's3-storage-'));
  const source = join(folder, 'source.pdf');
  writeFileSync(source, 'content');

  const storageWith = (timeoutMs = 5000): S3Storage =>
    new S3Storage({
      endpoint: server.endpoint,
      region: 'us-east-1',
      bucket: 'documents',
      accessKeyId: 'an-id',
      secretAccessKey: 'a-secret',
      timeoutMs,
    });

  beforeAll(() => {
    server = startFakeS3();
  });
  beforeEach(() => {
    server.failWith(undefined);
    server.requests.length = 0;
  });
  afterAll(async () => {
    await server.stop();
    rmSync(folder, { recursive: true, force: true });
  });

  it('stores under the key in the bucket, with the type it was given', async () => {
    const key = newStorageKey();
    await storageWith().save(key, source, 'application/pdf');
    expect(server.objects.get(`/documents/${key}`)?.type).toBe('application/pdf');

    const stored = await storageWith().open(key);
    expect(stored?.size).toBe(7);
    expect(await new Response(stored?.stream()).text()).toBe('content');

    await storageWith().delete(key);
    expect(server.objects.has(`/documents/${key}`)).toBe(false);
    expect(await storageWith().open(key)).toBeUndefined();
  });

  it('a link leads to the storage, with the type and the name to answer with', async () => {
    const key = newStorageKey();
    const file = { storageKey: key, originalName: 'é "a".pdf', contentType: 'application/pdf' };
    const { url } = await storageWith().link(file, 'inline', { seconds: 60 });
    const { origin, pathname, searchParams } = new URL(url);
    expect([origin, pathname]).toEqual([server.endpoint, `/documents/${key}`]);
    expect(searchParams.get('X-Amz-Expires')).toBe('60');
    expect(searchParams.get('response-content-type')).toBe('application/pdf');
    expect(searchParams.get('response-content-disposition')).toBe(
      `inline; filename="_ _a_.pdf"; filename*=UTF-8''%C3%A9%20%22a%22.pdf`,
    );
    expect(server.requests).toEqual([]);
  });

  it.each(LONGEST_NAMES)('a link keeps the whole of the longest name, all %s', async (_, name) => {
    const file = {
      storageKey: newStorageKey(),
      originalName: name,
      contentType: 'application/pdf',
    };
    const { url } = await storageWith().link(file, 'attachment');
    expect(new URL(url).searchParams.get('response-content-disposition')).toEndWith(
      `filename*=UTF-8''${encodeURIComponent(name)}`,
    );
  });

  it('a refusal of the server is a 503 without its words', async () => {
    server.failWith({ status: 403, code: 'AccessDenied' });
    const storage = storageWith();
    const key = newStorageKey();
    for (const attempt of [
      () => storage.save(key, source, 'application/pdf'),
      () => storage.open(key),
      () => storage.delete(key),
    ]) {
      const error: unknown = await attempt().catch((reason: unknown) => reason);
      expect(error).toMatchObject({ statusCode: 503, errorCode: 'ERR_FILE_STORAGE_UNAVAILABLE' });
      expect((error as Error).message).not.toContain('AccessDenied');
    }
  });

  it('verify() asks for the bucket and gives the reason of the server', async () => {
    await storageWith().verify();
    expect(server.requests.map((request) => request.split('/', 2).join('/'))).toEqual([
      'GET /documents',
      'PUT /documents',
      'DELETE /documents',
    ]);
    expect(server.objects.size).toBe(0);

    server.failWith({ status: 404, code: 'NoSuchBucket' });
    const error: unknown = await storageWith()
      .verify()
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'NoSuchBucket' });
  });

  it('verify() finds a key that may read and not write, or not delete', async () => {
    for (const method of ['PUT', 'DELETE']) {
      server.failWith({ status: 403, code: 'AccessDenied', method });
      const error: unknown = await storageWith()
        .verify()
        .catch((reason: unknown) => reason);
      expect(error).toMatchObject({ code: 'AccessDenied' });
    }
    server.objects.clear();
  });

  it('a storage that fails or falls silent while a content is read breaks it off with the 503', async () => {
    const key = newStorageKey();
    await storageWith().save(key, source, 'application/pdf');
    for (const failure of [{ status: 403, code: 'AccessDenied' }, 'silence'] as const) {
      server.failWith(undefined);
      const stored = await storageWith(200).open(key);
      server.failWith(failure);
      const started = performance.now();
      const error: unknown = await stored
        ?.stream()
        .getReader()
        .read()
        .catch((reason: unknown) => reason);
      expect(error).toMatchObject({ statusCode: 503, errorCode: 'ERR_FILE_STORAGE_UNAVAILABLE' });
      expect(performance.now() - started).toBeLessThan(2000);
    }
  });

  it('a client that goes away while a piece is awaited is not logged as a failure', async () => {
    const key = newStorageKey();
    await storageWith().save(key, source, 'application/pdf');
    const errors = spyOn(logger, 'error');
    try {
      const reader = (await storageWith(200).open(key))?.stream().getReader();
      server.failWith('silence');
      const pending = reader?.read();
      await Bun.sleep(50);
      await reader?.cancel();
      expect((await pending)?.done).toBe(true);
      await Bun.sleep(250); // past the time limit too
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it('gives up on a server that accepts the connection and stays silent', async () => {
    server.failWith('silence');
    const storage = storageWith(50);
    const started = performance.now();
    const failures = await Promise.all(
      [
        storage.save(newStorageKey(), source, 'application/pdf'),
        storage.open(newStorageKey()),
        storage.delete(newStorageKey()),
        storage.verify(),
      ].map((attempt) => attempt.then(() => 'answered').catch((reason: unknown) => String(reason))),
    );
    expect(performance.now() - started).toBeLessThan(2000);
    expect(failures.at(-1)).toBe('Error: The storage did not answer within 50 ms');
    expect(failures.slice(0, 3).every((one) => one.startsWith('ServiceUnavailableError'))).toBe(
      true,
    );
  });
});
