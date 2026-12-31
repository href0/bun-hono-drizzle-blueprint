import { beforeEach, describe, expect, it } from 'bun:test';
import { Temporal } from 'temporal-polyfill';
import { asUser } from '../../../../test/helpers/signed-in';
import { createSqlRecorder, rowOf } from '../../../../test/helpers/sql-recorder';
import { NotFoundError } from '../../../core/errors';
import { files, type ProjectAttachment, type StoredFile } from '../../../database/schema';
import { ProjectAttachmentsRepository } from './project-attachments.repository';

const ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';
const PARENT_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9a';
const FILE_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9b';
const OWNER = '0192f1d0-7c2e-7a51-9b3e-00000000000a';

/** With real rows: test/integration/project-attachments.int.ts. */
describe('ProjectAttachmentsRepository (Unit)', () => {
  const recorder = createSqlRecorder();
  const repository = new ProjectAttachmentsRepository(recorder.txHost);

  beforeEach(() => {
    recorder.reset();
  });

  it('reads a live row only while its project is live and belongs to the signed-in user', async () => {
    expect(await asUser(OWNER, () => repository.findById(ID))).toBeNull();
    expect(recorder.statements.at(0)?.sql).toContain(
      '("projects"."deleted_at" is null and ("projects"."owner_id" = $1))',
    );
    expect(recorder.statements.at(0)?.params).toEqual([OWNER, ID, 1]);
  });

  it('creates under a live project of the owner only', async () => {
    const error: unknown = await asUser(OWNER, () =>
      repository.createForParent(PARENT_ID, { fileId: FILE_ID }),
    ).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(NotFoundError);
    expect(recorder.statements.at(-1)?.sql).toBe('ROLLBACK');
  });

  it('gives each attachment its own file, whatever the order the database answers in', async () => {
    const AT = Temporal.Instant.from('2026-12-27T03:00:00Z');
    const fileOf = (id: string): StoredFile => ({
      id,
      storageKey: `2026/12/${id}`,
      originalName: `${id}.pdf`,
      contentType: 'application/pdf',
      sizeBytes: 7,
      sha256: 'a'.repeat(64),
      storedAt: AT,
      attachedAt: AT,
      createdAt: AT,
      updatedAt: AT,
      createdBy: 'system',
      updatedBy: 'system',
      deletedAt: null,
      ownerId: OWNER,
    });
    const rows = [ID, FILE_ID].map((id) => ({ id, fileId: id }) as ProjectAttachment);
    recorder.respondWith([rowOf(files, fileOf(FILE_ID)), rowOf(files, fileOf(ID))]);
    const found = await repository.withFiles(rows);
    expect(found.map(({ attachment, file }) => [attachment.id, file.id])).toEqual([
      [ID, ID],
      [FILE_ID, FILE_ID],
    ]);
  });

  it("lists the project's rows, the page and the total under the same conditions", async () => {
    recorder.respondWith([[PARENT_ID]], [[PARENT_ID]], [], [[0]]);
    expect(
      await asUser(OWNER, () =>
        repository.findProjectAttachmentList(PARENT_ID, { page: 1, perPage: 10 }),
      ),
    ).toEqual({ rows: [], total: 0 });
    const queries = recorder.statements.map(({ sql }) => sql);
    expect(
      queries.some((sql) => sql.startsWith('select count(*) from "project_attachments"')),
    ).toBe(true);
  });

  it('reads the files of a page in one query, and of an empty page in none', async () => {
    expect(await repository.withFiles([])).toEqual([]);
    expect(recorder.statements).toHaveLength(0);

    const rows = [ID, PARENT_ID].map((id) => ({ id, fileId: id }) as ProjectAttachment);
    const error: unknown = await repository.withFiles(rows).catch((reason: unknown) => reason);
    expect(recorder.statements).toHaveLength(1);
    expect(recorder.statements.at(0)?.params).toEqual([ID, PARENT_ID]);
    // The foreign key rules this out; an answer without its file would hide the damage.
    expect(String(error)).toContain('has no file');
  });
});
