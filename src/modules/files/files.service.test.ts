import { describe, expect, it } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inPieces, samplePdf } from '../../../test/helpers/sample-files';
import { createFileStorage, type FileStorage } from '../../core/files';
import type { FilesRepository } from '../../database/files/files.repository';
import { FilesService } from './files.service';

const errorOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

/** Runs `fn` with a disk storage of its own; the contents left in it afterwards. */
const withStorage = async (fn: (storage: FileStorage) => Promise<void>): Promise<string[]> => {
  const path = mkdtempSync(join(tmpdir(), 'files-service-'));
  try {
    await fn(createFileStorage({ storage: 'disk', path }));
    return readdirSync(path, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
};

const repositoryWith = (create: (input: unknown) => Promise<unknown>): FilesRepository =>
  ({ create }) as unknown as FilesRepository;

describe('FilesService (Unit)', () => {
  const pdf = samplePdf();

  it('stores the content, then its row', async () => {
    const rows: Record<string, unknown>[] = [];
    const repository = repositoryWith((input) => {
      rows.push(input as Record<string, unknown>);
      return Promise.resolve(input);
    });
    const contents = await withStorage(async (storage) => {
      await new FilesService(repository, storage).upload('laporan.pdf', inPieces(pdf));
      const stored = await storage.open(String(rows[0]?.['storageKey']));
      expect(stored?.size).toBe(pdf.length);
    });
    expect(contents).toHaveLength(1);
    expect(rows).toEqual([
      {
        storageKey: expect.stringMatching(/^\d{4}\/\d{2}\/[0-9a-f-]{36}$/) as string,
        originalName: 'laporan.pdf',
        contentType: 'application/pdf',
        sizeBytes: pdf.length,
        sha256: new Bun.CryptoHasher('sha256').update(pdf).digest('hex'),
      },
    ]);
  });

  it('a row that cannot be written takes its content with it', async () => {
    const failure = new Error('database down');
    const contents = await withStorage(async (storage) => {
      const service = new FilesService(
        repositoryWith(() => Promise.reject(failure)),
        storage,
      );
      expect(await errorOf(service.upload('a.pdf', inPieces(pdf)))).toBe(failure);
    });
    expect(contents).toEqual([]);
  });

  it('a storage that fails writes no row', async () => {
    let rows = 0;
    const repository = repositoryWith(() => Promise.resolve((rows += 1)));
    const broken = createFileStorage({ storage: 'disk', path: '/dev/null/nowhere' });
    const error = await errorOf(
      new FilesService(repository, broken).upload('a.pdf', inPieces(pdf)),
    );
    expect(error).toMatchObject({ statusCode: 503 });
    expect(rows).toBe(0);
  });

  it('without a storage it answers 503 before it reads anything', async () => {
    const body = inPieces(pdf);
    const service = new FilesService(
      repositoryWith(() => Promise.resolve()),
      createFileStorage({ storage: 'none' }),
    );
    expect(await errorOf(service.upload('a.pdf', body))).toMatchObject({
      statusCode: 503,
      errorCode: 'ERR_FILE_STORAGE_UNAVAILABLE',
    });
    expect(body.locked).toBe(false);
  });
});
