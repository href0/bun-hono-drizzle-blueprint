import { beforeEach, describe, expect, it } from 'bun:test';
import { createSqlRecorder, rowOf } from '../../../test/helpers/sql-recorder';
import { parseInstant } from '../../utils/datetime.util';
import { files, type StoredFile } from '../schema';
import { UnusedFilesRepository } from './unused-files.repository';

const FILE = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';
const AT = parseInstant('2026-12-27T03:00:00Z');
const BEFORE = parseInstant('2026-12-28T12:00:00Z');
const UNUSED = '"files"."attached_at" is null and "files"."created_at" < $';
const row: StoredFile = {
  id: FILE,
  storageKey: '2026/12/key',
  originalName: 'laporan.pdf',
  contentType: 'application/pdf',
  sizeBytes: 7,
  sha256: 'a'.repeat(64),
  storedAt: AT,
  attachedAt: null,
  createdAt: AT,
  updatedAt: AT,
  createdBy: 'system',
  updatedBy: 'system',
  deletedAt: null,
  ownerId: '0192f1d0-7c2e-7a51-9b3e-00000000000a',
};

/** Beside `attach()` on a real database: test/integration/files.int.ts. */
describe('UnusedFilesRepository (Unit)', () => {
  const recorder = createSqlRecorder();
  const repository = new UnusedFilesRepository(recorder.txHost);

  beforeEach(() => {
    recorder.reset();
  });

  it('counts and finds only old uploads no record took', async () => {
    recorder.respondWith([[3]]);
    expect(await repository.count(BEFORE)).toBe(3);
    recorder.respondWith([[FILE]]);
    expect(await repository.findIds(BEFORE, 100, 'after')).toEqual([FILE]);
    for (const { sql } of recorder.statements) expect(sql).toContain(UNUSED);
    expect(recorder.statements.at(1)?.sql).toContain('order by "files"."id" asc limit');
  });

  /** What a call sent, by the first words of each statement. */
  const sent = (): string[] =>
    recorder.statements.map(({ sql }) => sql.split(' ').slice(0, 3).join(' ').toLowerCase());
  const WITHDRAW = [
    'begin',
    'select "id", "storage_key",',
    'update "files" set',
    'insert into "record_changes"',
    'commit',
  ];
  const DELETE = [
    'begin',
    'select "id", "storage_key",',
    'insert into "record_changes"',
    'delete from "files"',
  ];
  const withdrawn = { ...row, storedAt: null };

  it('withdraws the file and commits; then the row goes, and the content last', async () => {
    recorder.respondWith([rowOf(files, row)], [], [], [rowOf(files, withdrawn)]);
    const removed: { key: string; statements: number }[] = [];
    const done = await repository.remove(FILE, BEFORE, async (key) => {
      removed.push({ key, statements: recorder.statements.length });
    });

    expect(done).toBe(true);
    expect(sent()).toEqual([...WITHDRAW, ...DELETE, 'commit']);
    const locks = recorder.statements.filter(({ sql }) => sql.endsWith('for update'));
    expect(locks).toHaveLength(2);
    for (const { sql } of locks) expect(sql).toContain(UNUSED);
    // An upload that ended meanwhile is a file again: the second lock does not find it.
    expect(locks.at(1)?.sql).toContain('"files"."stored_at" is null');
    expect(recorder.statements.at(2)?.sql).toStartWith('update "files" set "stored_at" = ');
    // After the DELETE and before the last COMMIT.
    expect(removed).toEqual([{ key: '2026/12/key', statements: 9 }]);
  });

  it('one that was never stored, or that an earlier run withdrew, is not changed again', async () => {
    recorder.respondWith([rowOf(files, withdrawn)], [rowOf(files, withdrawn)]);
    expect(await repository.remove(FILE, BEFORE, () => Promise.resolve())).toBe(true);
    expect(sent()).toEqual(['begin', 'select "id", "storage_key",', 'commit', ...DELETE, 'commit']);
  });

  it('leaves an upload that ended between the two transactions, with its content', async () => {
    recorder.respondWith([rowOf(files, withdrawn)], []);
    let removed = 0;
    expect(await repository.remove(FILE, BEFORE, async () => void (removed += 1))).toBe(false);
    expect(removed).toBe(0);
  });

  it('leaves a file that a record took meanwhile, with its content', async () => {
    recorder.respondWith([]);
    let removed = 0;
    expect(await repository.remove(FILE, BEFORE, async () => void (removed += 1))).toBe(false);
    expect(removed).toBe(0);
    expect(recorder.statements.some(({ sql }) => sql.startsWith('delete'))).toBe(false);
  });

  it('a content that cannot be deleted brings the row back, but not the file', async () => {
    recorder.respondWith([rowOf(files, row)], [], [], [rowOf(files, withdrawn)]);
    const failure = new Error('storage down');
    const outcome: unknown = await repository
      .remove(FILE, BEFORE, () => Promise.reject(failure))
      .catch((error: unknown) => error);
    expect(outcome).toBe(failure);
    expect(sent()).toEqual([...WITHDRAW, ...DELETE, 'rollback']);
  });
});
