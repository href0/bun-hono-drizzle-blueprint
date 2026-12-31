import { afterAll, afterEach, describe, expect, it, spyOn } from 'bun:test';
import { rmSync } from 'node:fs';
import { HERMETIC_ENV } from '../../../../test/setup/hermetic-env';
import { logger } from '../../logger';
import { createFileStorage, fileStorage, reportFileStorage } from './create-storage';
import { newStorageKey } from './storage-key';

const S3 = {
  storage: 's3',
  endpoint: 'http://127.0.0.1:1',
  region: 'us-east-1',
  bucket: 'documents',
  accessKeyId: 'an-id',
  secretAccessKey: 'a-secret-value',
  timeoutMs: 1000,
} as const;

describe('createFileStorage', () => {
  it('makes the storage the configuration names', () => {
    expect(createFileStorage({ storage: 'disk', path: '/tmp/x' }).kind).toBe('disk');
    expect(createFileStorage(S3).kind).toBe('s3');
    // The tests themselves: a folder outside the project (test/setup/hermetic-env.ts).
    expect(fileStorage.kind).toBe('disk');
  });

  it('without a storage everything is a 503 that says so to the client only in general', async () => {
    const none = createFileStorage({ storage: 'none' });
    for (const attempt of [
      () => none.save(newStorageKey(), '/tmp/x', 'text/plain'),
      () => none.open(newStorageKey()),
      () => none.delete(newStorageKey()),
    ]) {
      const error: unknown = await attempt().catch((reason: unknown) => reason);
      expect(error).toMatchObject({
        statusCode: 503,
        errorCode: 'ERR_FILE_STORAGE_UNAVAILABLE',
        message: 'File storage is not available at the moment',
      });
    }
  });
});

describe('reportFileStorage (at startup)', () => {
  const spies = { info: spyOn(logger, 'info'), warn: spyOn(logger, 'warn') };
  afterEach(() => {
    for (const spy of Object.values(spies)) spy.mockClear();
  });
  // The check creates the folder.
  afterAll(() => {
    rmSync(HERMETIC_ENV.FILES_DISK_PATH, { recursive: true, force: true });
  });

  it('says that files can be stored', async () => {
    await reportFileStorage();
    expect(spies.info).toHaveBeenCalledWith({ storage: 'disk' }, 'File storage is ready');
    expect(spies.warn).not.toHaveBeenCalled();
  });

  it('warns with the reason and never throws: the server starts without files', async () => {
    await reportFileStorage(createFileStorage({ storage: 'none' }));
    expect(spies.warn.mock.calls.at(0)?.at(0)).toEqual({
      err: 'FILES_STORAGE is not set',
      storage: 'none',
    });

    await reportFileStorage(createFileStorage(S3));
    const [context] = spies.warn.mock.calls.at(1) ?? [];
    expect(context).toMatchObject({ storage: 's3' });
    expect(JSON.stringify(context)).not.toContain('a-secret-value');
    expect(spies.info).not.toHaveBeenCalled();
  });
});
