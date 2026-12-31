import { describe, expect, it } from 'bun:test';
import { NotFoundError } from '../../../core/errors';
import type { FileLink, FileStorage } from '../../../core/files';
import type { Download } from '../../../core/response';
import type { AttachResult, FilesRepository } from '../../../database/files/files.repository';
import type { ProjectAttachment, StoredFile } from '../../../database/schema';
import type { ProjectAttachmentsRepository } from './project-attachments.repository';
import { ProjectAttachmentsService } from './project-attachments.service';
import { runInFakeTransaction } from '../../../database/transaction-host';

const ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';
const MISSING = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9f';
const PARENT_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9a';
const FILE_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9b';
const attachment = { id: ID, projectId: PARENT_ID, fileId: FILE_ID } as ProjectAttachment;
const file = { id: FILE_ID } as StoredFile;

const errorOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

/** A stand-in transaction that commits: `@Transactional()` joins it. */
const inTransaction = <T>(fn: () => Promise<T>): Promise<T> => runInFakeTransaction({}, fn);

const byId = (id: string): Promise<ProjectAttachment | null> =>
  Promise.resolve(id === ID ? attachment : null);

/** Says what it was asked for: who may ask is decided before. */
const storage = {
  download: (sent: StoredFile, disposition: string) => Promise.resolve([sent, disposition]),
  link: (sent: StoredFile, disposition: string) => Promise.resolve([sent, disposition]),
} as unknown as FileStorage;

const serviceWith = (attached: AttachResult = { file }, calls: unknown[][] = []) =>
  new ProjectAttachmentsService(
    {
      createForParent: (parentId: string, values: unknown) => {
        calls.push(['createForParent', parentId, values]);
        return Promise.resolve(attachment);
      },
      findProjectAttachmentList: () => Promise.resolve({ rows: [attachment], total: 5 }),
      findById: byId,
      softDeleteById: byId,
      restoreById: byId,
      withFiles: (rows: ProjectAttachment[]) =>
        Promise.resolve(rows.map((row) => ({ attachment: row, file }))),
    } as unknown as ProjectAttachmentsRepository,
    { attach: () => Promise.resolve(attached) } as unknown as FilesRepository,
    storage,
  );

/** The transaction around taking the file: test/integration/project-attachments.int.ts. */
describe('ProjectAttachmentsService (Unit)', () => {
  const create = (attached: AttachResult, calls: unknown[][]): Promise<unknown> =>
    inTransaction(() =>
      serviceWith(attached, calls).createProjectAttachment(PARENT_ID, { fileId: FILE_ID }),
    );

  it('takes the file, then adds it to the project of the path', async () => {
    const calls: unknown[][] = [];
    expect(await create({ file }, calls)).toEqual({ attachment, file });
    expect(calls).toEqual([['createForParent', PARENT_ID, { fileId: FILE_ID }]]);
  });

  it('refuses a file that is not the caller’s (404) or already used (409), and adds nothing', async () => {
    const calls: unknown[][] = [];
    expect(await errorOf(create({ refused: 'not_found' }, calls))).toBeInstanceOf(NotFoundError);
    const conflict = await errorOf(create({ refused: 'already_attached' }, calls));
    expect(conflict).toMatchObject({ statusCode: 409, errorCode: 'ERR_FILE_ALREADY_ATTACHED' });
    expect(calls).toEqual([]);
  });

  it('lists a page with the file of each row, and the total', async () => {
    expect(await serviceWith().listProjectAttachments(PARENT_ID, { page: 1, perPage: 10 })).toEqual(
      { records: [{ attachment, file }], total: 5 },
    );
  });

  it('hands out the file of an attachment it may read, and asks the storage for no other', async () => {
    const service = serviceWith();
    const asked = [file, 'inline'] as unknown;
    expect(await service.downloadProjectAttachment(ID, 'inline')).toEqual(asked as Download);
    expect(await service.linkProjectAttachment(ID, 'inline')).toEqual(asked as FileLink);
    for (const attempt of [
      service.downloadProjectAttachment(MISSING, 'inline'),
      service.linkProjectAttachment(MISSING, 'inline'),
    ]) {
      expect(await errorOf(attempt)).toBeInstanceOf(NotFoundError);
    }
  });

  it('finds, deletes and restores by id; each is a NotFoundError for a missing row', async () => {
    const service = serviceWith();
    expect(await service.getProjectAttachmentById(ID)).toEqual({ attachment, file });
    await service.deleteProjectAttachment(ID);
    expect(await service.restoreProjectAttachment(ID)).toEqual({ attachment, file });
    for (const attempt of [
      service.getProjectAttachmentById(MISSING),
      service.deleteProjectAttachment(MISSING),
      service.restoreProjectAttachment(MISSING),
    ]) {
      expect(await errorOf(attempt)).toBeInstanceOf(NotFoundError);
    }
  });
});
