import { beforeEach, describe, expect, it } from 'bun:test';
import { Temporal } from 'temporal-polyfill';
import { asUser } from '../../../test/helpers/signed-in';
import { createSqlRecorder, rowOf } from '../../../test/helpers/sql-recorder';
import { files, type StoredFile } from '../schema';
import { FilesRepository } from './files.repository';

const OWNER = '0192f1d0-7c2e-7a51-9b3e-00000000000a';
const FILE = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';

/** Two real users: test/integration/files.int.ts. */
describe('FilesRepository (Unit)', () => {
  const recorder = createSqlRecorder();
  const repository = new FilesRepository(recorder.txHost);

  beforeEach(() => {
    recorder.reset();
  });

  it('reads files of the signed-in user only', async () => {
    await asUser(OWNER, () => repository.findById(FILE));
    const [read] = recorder.statements;
    expect(read.sql).toContain('"files"."deleted_at" is null and ("files"."owner_id" = $1)');
    expect(read.params).toEqual([OWNER, FILE, 1]);
  });

  it('stores a file as an upload of the signed-in user that nobody uses yet', async () => {
    const input = {
      storageKey: '2026/12/key',
      originalName: 'laporan.pdf',
      contentType: 'application/pdf',
      sizeBytes: 7,
      sha256: 'a'.repeat(64),
    };
    const stored: StoredFile = {
      ...input,
      id: FILE,
      attachedAt: null,
      createdAt: Temporal.Instant.from('2026-12-27T03:00:00Z'),
      updatedAt: Temporal.Instant.from('2026-12-27T03:00:00Z'),
      createdBy: `user:${OWNER}`,
      updatedBy: `user:${OWNER}`,
      deletedAt: null,
      ownerId: OWNER,
    };
    recorder.respondWith([rowOf(files, stored)]);

    expect(await asUser(OWNER, () => repository.create(input))).toEqual(stored);
    expect(recorder.statements.at(0)?.sql).toStartWith('insert into "files"');
    expect(recorder.statements.at(0)?.params).toContain(OWNER);
  });

  it('refuses to work without a signed-in user', async () => {
    const error: unknown = await repository.findById(FILE).catch((reason: unknown) => reason);
    expect(String(error)).toContain('without a signed-in user');
  });
});
