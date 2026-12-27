import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newStorageKey, type FileStorage } from '../../src/core/files';
import { ApiError } from '../../src/core/errors';

/** Keys a client could have sent; none of them may reach a storage. */
export const FOREIGN_KEYS = [
  '',
  '/',
  '..',
  '../../etc/passwd',
  '/etc/passwd',
  '2026/../../etc/passwd',
  '2026/12/report.pdf',
  '2026\\..\\secret',
  '2026//12',
  '2026/12/',
  'Report',
  '2026/12/a\0b',
  '2026/12/a\n',
  `2026/12/${'a'.repeat(255)}`,
];

/** Awaited first, asserted after: also used by the integration suite (testing.md §7). */
const errorOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

const sha256 = (content: ArrayBuffer | Uint8Array): string =>
  new Bun.CryptoHasher('sha256').update(content).digest('hex');

/** More than one part of a multipart upload (5 MiB each), and no whole number of them. */
const LARGE = 12 * 1024 * 1024 + 7;

/**
 * What every `FileStorage` does (D129), the same for each kind: called with the disk in the unit
 * tests, and with the disk and a real S3 server in `test/integration/files.int.ts`.
 */
export const describeFileStorage = (name: string, create: () => FileStorage): void => {
  describe(`${name} keeps the contract of FileStorage`, () => {
    let folder = '';
    let storage: FileStorage;

    beforeAll(() => {
      folder = mkdtempSync(join(tmpdir(), 'file-storage-'));
      storage = create();
    });
    afterAll(() => {
      rmSync(folder, { recursive: true, force: true });
    });

    /** A local file, like the temporary one of an upload. */
    const local = async (content: Uint8Array): Promise<string> => {
      const path = join(folder, crypto.randomUUID());
      await Bun.write(path, content);
      return path;
    };
    const contentOf = async (key: string): Promise<Uint8Array | undefined> => {
      const stored = await storage.open(key);
      return stored && new Uint8Array(await new Response(stored.stream()).arrayBuffer());
    };

    it('is ready', async () => {
      expect(await errorOf(storage.verify())).toBeUndefined();
    });

    it.each([
      ['a small file', 60_000],
      ['a large file, in several parts', LARGE],
      ['an empty file', 0],
    ])('stores %s and reads the same bytes back', async (_title, size) => {
      const content = crypto.getRandomValues(new Uint8Array(Math.min(size, 65_536)));
      const whole = new Uint8Array(size).map((_, index) => content[index % content.length] ?? 0);
      const source = await local(whole);
      const key = newStorageKey();

      await storage.save(key, source, 'application/pdf');

      expect((await storage.open(key))?.size).toBe(size);
      expect(sha256((await contentOf(key)) ?? new Uint8Array(1))).toBe(sha256(whole));
      // A copy: the local file is the caller's to remove.
      expect(await Bun.file(source).exists()).toBe(true);
    });

    it('finds nothing under a key nobody stored', async () => {
      expect(await storage.open(newStorageKey())).toBeUndefined();
    });

    it('deletes one content and no other; deleting it again is no error', async () => {
      const [gone, kept] = [newStorageKey(), newStorageKey()];
      const source = await local(new TextEncoder().encode('content'));
      await storage.save(gone, source, 'text/plain');
      await storage.save(kept, source, 'text/plain');

      await storage.delete(gone);
      await storage.delete(gone);

      expect(await storage.open(gone)).toBeUndefined();
      expect((await storage.open(kept))?.size).toBe(7);
    });

    it('a save that fails is a 503 and leaves nothing behind', async () => {
      const key = newStorageKey();
      const error = await errorOf(storage.save(key, join(folder, 'missing'), 'text/plain'));
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        statusCode: 503,
        errorCode: 'ERR_FILE_STORAGE_UNAVAILABLE',
      });
      // What went wrong stays in the log.
      expect((error as Error).message).not.toContain(folder);
      expect(await storage.open(key)).toBeUndefined();
    });

    it('refuses a key the application did not make, before the storage sees it', async () => {
      const source = await local(new TextEncoder().encode('content'));
      for (const key of FOREIGN_KEYS) {
        for (const refused of [
          () => storage.save(key, source, 'text/plain'),
          () => storage.open(key),
          () => storage.delete(key),
        ]) {
          expect(await errorOf(refused())).toMatchObject({
            statusCode: 500,
            message: expect.stringContaining('Not a storage key') as string,
          });
        }
      }
    });
  });
};
