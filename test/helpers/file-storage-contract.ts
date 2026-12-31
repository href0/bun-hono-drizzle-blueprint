import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newStorageKey, type FileStorage } from '../../src/core/files';
import { ApiError } from '../../src/core/errors';
import { parseInstant } from '../../src/utils/datetime.util';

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

/** 255 characters, what `POST /files` accepts: the last ones take the most bytes. */
export const LONGEST_NAMES = ['a', 'é', '報'].map(
  (letter) => [letter, `${letter.repeat(251)}.pdf`] as const,
);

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

    it('hands a file over under a name that is true, and shows only what is safe to show', async () => {
      const storageKey = newStorageKey();
      await storage.save(storageKey, await local(new TextEncoder().encode('content')), 'x/y');
      const send = (originalName: string, contentType: string, wanted: 'attachment' | 'inline') =>
        storage.download({ storageKey, originalName, contentType }, wanted);

      const pdf = await send('laporan.PDF', 'application/pdf', 'inline');
      expect(pdf).toMatchObject({ fileName: 'laporan.PDF', disposition: 'inline' });
      expect(await new Response(pdf.stream()).text()).toBe('content');
      expect(await send('page.html', 'application/pdf', 'attachment')).toMatchObject({
        fileName: 'page.html.pdf',
        disposition: 'attachment',
      });
      const sheet = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      expect((await send('a.xlsx', sheet, 'inline')).disposition).toBe('attachment');
      expect((await send('a.html', 'text/html', 'inline')).disposition).toBe('attachment');
    });

    it('a content that is gone although a row names it is a 503, not an empty file', async () => {
      const missing = {
        storageKey: newStorageKey(),
        originalName: 'a.pdf',
        contentType: 'application/pdf',
      };
      expect(await errorOf(storage.download(missing, 'inline'))).toMatchObject({
        statusCode: 503,
        errorCode: 'ERR_FILE_STORAGE_UNAVAILABLE',
      });
    });

    it('makes a link that says when it ends', async () => {
      const file = {
        storageKey: newStorageKey(),
        originalName: 'a.pdf',
        contentType: 'application/pdf',
      };
      const now = parseInstant('2026-12-29T03:00:00Z');
      const link = await storage.link(file, 'inline', { seconds: 60, now });
      expect(link.expiresAt.toString()).toBe('2026-12-29T03:01:00Z');
      expect(URL.canParse(link.url, 'https://api.example.com')).toBe(true);
      const standard = await storage.link(file, 'inline', { now });
      expect(standard.expiresAt.toString()).toBe('2026-12-29T03:05:00Z');
    });

    it.each(LONGEST_NAMES)('makes a link for the longest name, all %s', async (_letter, name) => {
      const file = {
        storageKey: newStorageKey(),
        originalName: name,
        contentType: 'application/pdf',
      };
      expect(await errorOf(storage.link(file, 'inline'))).toBeUndefined();
    });

    it('refuses a key the application did not make, before the storage sees it', async () => {
      const source = await local(new TextEncoder().encode('content'));
      for (const key of FOREIGN_KEYS) {
        for (const refused of [
          () => storage.save(key, source, 'text/plain'),
          () => storage.open(key),
          () => storage.delete(key),
          () => storage.link({ storageKey: key, originalName: 'a', contentType: 'b' }, 'inline'),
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
