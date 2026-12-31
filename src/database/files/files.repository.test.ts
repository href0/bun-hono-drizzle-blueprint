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
    expect(read.sql).toContain(
      '"files"."deleted_at" is null and ("files"."owner_id" = $1) and "files"."stored_at" is not null',
    );
    expect(read.params).toEqual([OWNER, FILE, 1]);
  });

  it('writes the row of an upload of the signed-in user, not stored and used by nobody yet', async () => {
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
      storedAt: null,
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

  const upload = {
    id: FILE,
    storageKey: '2026/12/key',
    originalName: 'laporan.pdf',
    contentType: 'application/pdf',
    sizeBytes: 7,
    sha256: 'a'.repeat(64),
    storedAt: Temporal.Instant.from('2026-12-27T03:00:01Z'),
    attachedAt: null,
    createdAt: Temporal.Instant.from('2026-12-27T03:00:00Z'),
    updatedAt: Temporal.Instant.from('2026-12-27T03:00:00Z'),
    createdBy: `user:${OWNER}`,
    updatedBy: `user:${OWNER}`,
    deletedAt: null,
    ownerId: OWNER,
  } satisfies StoredFile;

  it('markStored() records when the content was there, for its own user only (D140)', async () => {
    const row = { ...upload, storedAt: null };
    recorder.respondWith([rowOf(files, row)], [rowOf(files, upload)]);
    expect(await asUser(OWNER, () => repository.markStored(FILE))).toEqual(upload);
    const [, lock, update, trail] = recorder.statements;
    // Not limited to stored files, as every read is: it would never find the row.
    expect(lock.sql).toMatch(/"owner_id" = [^ ]*\) .*for update$/);
    expect(lock.sql).not.toContain('"stored_at" is not null');
    expect(update.sql).toStartWith('update "files" set "stored_at" = ');
    expect(trail.sql).toStartWith('insert into "record_changes"');

    recorder.reset();
    expect(await asUser(OWNER, () => repository.markStored(FILE))).toBeNull();
  });

  describe('attach() (D131)', () => {
    const at = Temporal.Instant.from('2026-12-27T04:00:00Z');
    const attach = (...found: StoredFile[]) => {
      recorder.respondWith(found.map((file) => rowOf(files, file)));
      return asUser(OWNER, () => repository.attach(FILE));
    };

    it('locks the file of the signed-in user before it looks at it', async () => {
      expect(await attach()).toEqual({ refused: 'not_found' });
      expect(recorder.statements.at(1)?.sql).toMatch(/"owner_id" = .* for update$/);
      expect(recorder.statements.at(1)?.params).toContain(OWNER);
    });

    it('refuses a deleted or unfinished file like a missing one, and a file that is used', async () => {
      expect(await attach({ ...upload, deletedAt: at })).toEqual({ refused: 'not_found' });
      expect(await attach({ ...upload, storedAt: null })).toEqual({ refused: 'not_found' });
      expect(await attach({ ...upload, attachedAt: at })).toEqual({ refused: 'already_attached' });
      // Each of them stops at the first look: BEGIN, the lock, COMMIT.
      expect(recorder.statements).toHaveLength(9);
    });
  });

  it('refuses to work without a signed-in user', async () => {
    const error: unknown = await repository.findById(FILE).catch((reason: unknown) => reason);
    expect(String(error)).toContain('without a signed-in user');
  });
});
