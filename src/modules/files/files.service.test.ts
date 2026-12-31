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

const ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';

type Input = Record<string, unknown> & { storageKey: string };

/** Rows in memory. `onCreate` and `onMark` run first, and may fail; `gone` = the row was purged. */
const rowsInMemory = ({
  onCreate = async (_input: Input): Promise<void> => undefined,
  onMark = async (): Promise<void> => undefined,
  gone = false,
} = {}) => {
  const rows: (Input & { stored: boolean })[] = [];
  const repository = {
    create: async (input: Input) => {
      await onCreate(input);
      rows.push({ ...input, stored: false });
      return { id: ID };
    },
    markStored: async (id: string) => {
      expect(id).toBe(ID);
      await onMark();
      if (gone) return null;
      rows[0].stored = true;
      return rows[0];
    },
  } as unknown as FilesRepository;
  return { rows, repository };
};

describe('FilesService (Unit)', () => {
  const pdf = samplePdf();

  it('writes the row, then the content, then marks the row (D140)', async () => {
    const found: unknown[] = [];
    const contents = await withStorage(async (storage) => {
      const look = async (key: string): Promise<void> => {
        found.push((await storage.open(key))?.size);
      };
      const { rows, repository } = rowsInMemory({
        onCreate: ({ storageKey }) => look(storageKey),
        onMark: () => look(rows[0].storageKey),
      });
      const answer = await new FilesService(repository, storage).upload('a.pdf', inPieces(pdf));
      expect(answer).toMatchObject({ stored: true });
    });
    expect(found).toEqual([undefined, pdf.length]);
    expect(contents).toHaveLength(1);
  });

  it('the row says what was received', async () => {
    const { rows, repository } = rowsInMemory();
    await withStorage(async (storage) => {
      await new FilesService(repository, storage).upload('laporan.pdf', inPieces(pdf));
    });
    expect(rows).toEqual([
      {
        stored: true,
        storageKey: expect.stringMatching(/^\d{4}\/\d{2}\/[0-9a-f-]{36}$/) as string,
        originalName: 'laporan.pdf',
        contentType: 'application/pdf',
        sizeBytes: pdf.length,
        sha256: new Bun.CryptoHasher('sha256').update(pdf).digest('hex'),
      },
    ]);
  });

  it('a row that cannot be written stores nothing', async () => {
    const failure = new Error('database down');
    const { repository } = rowsInMemory({ onCreate: () => Promise.reject(failure) });
    const contents = await withStorage(async (storage) => {
      const service = new FilesService(repository, storage);
      expect(await errorOf(service.upload('a.pdf', inPieces(pdf)))).toBe(failure);
    });
    expect(contents).toEqual([]);
  });

  it('a storage that fails leaves the row unmarked: it may still finish later', async () => {
    const { rows, repository } = rowsInMemory();
    const broken = createFileStorage({ storage: 'disk', path: '/dev/null/nowhere' });
    const error = await errorOf(
      new FilesService(repository, broken).upload('a.pdf', inPieces(pdf)),
    );
    expect(error).toMatchObject({ statusCode: 503, errorCode: 'ERR_FILE_STORAGE_UNAVAILABLE' });
    expect(rows).toMatchObject([{ stored: false }]);
  });

  it('a mark that fails leaves the row and its content to files:purge', async () => {
    const failure = new Error('database down');
    const { rows, repository } = rowsInMemory({ onMark: () => Promise.reject(failure) });
    const contents = await withStorage(async (storage) => {
      const service = new FilesService(repository, storage);
      expect(await errorOf(service.upload('a.pdf', inPieces(pdf)))).toBe(failure);
    });
    expect(rows).toMatchObject([{ stored: false }]);
    expect(contents).toHaveLength(1);
  });

  it('a row that was purged meanwhile takes the content with it: nothing else would find it', async () => {
    const { repository } = rowsInMemory({ gone: true });
    const contents = await withStorage(async (storage) => {
      const service = new FilesService(repository, storage);
      expect(await errorOf(service.upload('a.pdf', inPieces(pdf)))).toMatchObject({
        statusCode: 503,
      });
    });
    expect(contents).toEqual([]);
  });

  it('without a storage it answers 503 before it reads anything', async () => {
    const body = inPieces(pdf);
    const { rows, repository } = rowsInMemory();
    const service = new FilesService(repository, createFileStorage({ storage: 'none' }));
    expect(await errorOf(service.upload('a.pdf', body))).toMatchObject({
      statusCode: 503,
      errorCode: 'ERR_FILE_STORAGE_UNAVAILABLE',
    });
    expect(body.locked).toBe(false);
    expect(rows).toEqual([]);
  });
});
