import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { signedIn } from '../../../../test/helpers/signed-in';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import { NotFoundError } from '../../../core/errors';
import { globalErrorHandler, requestContextMiddleware } from '../../../core/middlewares';
import type { ProjectAttachment, StoredFile } from '../../../database/schema';
import { projectAttachmentNotFoundMessage } from './project-attachments.messages';
import {
  projectAttachmentsParentRouter,
  projectAttachmentsRouter,
} from './project-attachments.routes';
import { projectAttachmentsService } from './project-attachments.service';

const ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';
const MISSING = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9f';
const PARENT_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9a';

const AT = Temporal.Instant.from('2026-12-27T03:00:00Z');
const FILE_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9b';
const record = {
  attachment: { id: ID, projectId: PARENT_ID, fileId: FILE_ID, createdAt: AT } as ProjectAttachment,
  file: {
    id: FILE_ID,
    originalName: 'laporan.pdf',
    contentType: 'application/pdf',
    sizeBytes: 7,
  } as StoredFile,
};

const app = new Hono();
app.use('*', requestContextMiddleware());
app.use('*', signedIn());
app.route('/projects/:projectId/attachments', projectAttachmentsParentRouter);
app.route('/project-attachments', projectAttachmentsRouter);
app.onError(globalErrorHandler);

const collection = `/projects/${PARENT_ID}/attachments`;

const send = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

describe('ProjectAttachmentsController (through its routes)', () => {
  const spies: { mockRestore: () => void }[] = [];
  const parents: string[] = [];
  let list: ReturnType<typeof spyOn>;

  beforeAll(() => {
    list = spyOn(projectAttachmentsService, 'listProjectAttachments').mockImplementation(
      async () => ({
        records: [record],
        total: 1,
      }),
    );
    spies.push(
      list,
      spyOn(projectAttachmentsService, 'createProjectAttachment').mockImplementation(
        async (parentId) => {
          parents.push(parentId);
          return record;
        },
      ),
      spyOn(projectAttachmentsService, 'getProjectAttachmentById').mockImplementation(
        async (id) => {
          if (id !== ID) throw new NotFoundError(projectAttachmentNotFoundMessage(id));
          return record;
        },
      ),
      spyOn(projectAttachmentsService, 'downloadProjectAttachment').mockImplementation(
        async (_id, disposition) => ({
          contentType: 'application/pdf',
          fileName: 'laporan.pdf',
          disposition,
          stream: () => new Blob(['content']).stream(),
        }),
      ),
      spyOn(projectAttachmentsService, 'linkProjectAttachment').mockImplementation(
        async (_id, disposition) => ({ url: `/${disposition}`, expiresAt: AT }),
      ),
      spyOn(projectAttachmentsService, 'deleteProjectAttachment').mockImplementation(
        async () => undefined,
      ),
      spyOn(projectAttachmentsService, 'restoreProjectAttachment').mockImplementation(
        async () => record,
      ),
    );
  });

  afterAll(() => {
    for (const spy of spies) spy.mockRestore();
  });

  it('creates under the project of the path (201, snake_case)', async () => {
    const res = await app.request(collection, send('POST', { file_id: FILE_ID }));
    const body = (await res.json()) as { data: { project_id: string } };

    expect(res.status).toBe(201);
    expect(body.data.project_id).toBe(PARENT_ID);
    expect(parents).toEqual([PARENT_ID]);
  });

  it('rejects an invalid parent id or body (400) before the service', async () => {
    expect(
      (await app.request('/projects/not-a-uuid/attachments', send('POST', { file_id: FILE_ID })))
        .status,
    ).toBe(400);
    expect((await app.request(collection, send('POST', {}))).status).toBe(400);
  });

  it("lists the project's rows with pagination meta", async () => {
    const res = await app.request(`${collection}?page=1&per_page=10`);
    const body = (await res.json()) as { meta: unknown };

    expect(res.status).toBe(200);
    expect(body.meta).toEqual({ current_page: 1, per_page: 10, total_items: 1, total_pages: 1 });
  });

  it('passes sort parsed; a column outside the allowlist or an unknown parameter is a 400', async () => {
    list.mockClear();
    expect((await app.request(`${collection}?sort=-created_at`)).status).toBe(200);
    expect(list.mock.calls[0]?.[1]).toEqual({
      page: 1,
      perPage: 10,
      sort: [{ field: 'createdAt', direction: 'desc' }],
    });
    for (const query of ['sort=file_id', 'project_id=x', 'q=x']) {
      expect((await app.request(`${collection}?${query}`)).status).toBe(400);
    }
  });

  it('gets by its own id, and a missing id is a 404', async () => {
    expect((await app.request(`/project-attachments/${ID}`)).status).toBe(200);
    const res = await app.request(`/project-attachments/${MISSING}`);
    const body = (await res.json()) as { error: { code: string } };

    expect(res.status).toBe(404);
    expect(body.error.code).toBe('ERR_NOT_FOUND');
  });

  it('sends the file as it is, shown only when asked for', async () => {
    const path = `/project-attachments/${ID}/content`;
    const saved = await app.request(path);
    expect([saved.status, await saved.text()]).toEqual([200, 'content']);
    expect(saved.headers.get('Content-Type')).toBe('application/pdf');
    expect(saved.headers.get('Content-Disposition')).toStartWith('attachment; ');
    const shown = await app.request(`${path}?disposition=inline`);
    expect(shown.headers.get('Content-Disposition')).toStartWith('inline; ');
    expect((await app.request(`${path}?disposition=other`)).status).toBe(400);
  });

  it('answers a link with its end', async () => {
    const res = await app.request(`/project-attachments/${ID}/link?disposition=inline`, {
      method: 'POST',
    });
    const body = (await res.json()) as { data: unknown };
    expect(res.status).toBe(200);
    expect(body.data).toEqual({ url: '/inline', expires_at: '2026-12-27T03:00:00.000Z' });
  });

  it('deletes and restores by its own id', async () => {
    expect((await app.request(`/project-attachments/${ID}`, { method: 'DELETE' })).status).toBe(
      200,
    );
    expect(
      (await app.request(`/project-attachments/${ID}/restore`, { method: 'POST' })).status,
    ).toBe(200);
  });
});
