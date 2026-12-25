import { signedIn } from '../../../../test/helpers/signed-in';
import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import { NotFoundError } from '../../../core/errors';
import { globalErrorHandler, requestContextMiddleware } from '../../../core/middlewares';
import type { ProjectComment } from '../../../database/schema';
import { projectCommentNotFoundMessage } from './project-comments.messages';
import { projectCommentsParentRouter, projectCommentsRouter } from './project-comments.routes';
import { projectCommentsService } from './project-comments.service';

const ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';
const MISSING = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9f';
const PARENT_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9a';

const record: ProjectComment = {
  id: ID,
  projectId: PARENT_ID,
  body: 'Sample',
  createdAt: Temporal.Instant.from('2026-10-05T03:00:00Z'),
  updatedAt: Temporal.Instant.from('2026-10-05T03:00:00Z'),
  createdBy: 'system',
  updatedBy: 'system',
  deletedAt: null,
};

const app = new Hono();
app.use('*', requestContextMiddleware());
app.use('*', signedIn());
app.route('/projects/:projectId/comments', projectCommentsParentRouter);
app.route('/project-comments', projectCommentsRouter);
app.onError(globalErrorHandler);

const collection = `/projects/${PARENT_ID}/comments`;

const send = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

describe('ProjectCommentsController (through its routes)', () => {
  const spies: { mockRestore: () => void }[] = [];
  const parents: string[] = [];
  let list: ReturnType<typeof spyOn>;

  beforeAll(() => {
    list = spyOn(projectCommentsService, 'listProjectComments').mockImplementation(async () => ({
      records: [record],
      nextCursor: 'bmV4dA',
    }));
    spies.push(
      list,
      spyOn(projectCommentsService, 'createProjectComment').mockImplementation(async (parentId) => {
        parents.push(parentId);
        return record;
      }),
      spyOn(projectCommentsService, 'getProjectCommentById').mockImplementation(async (id) => {
        if (id !== ID) throw new NotFoundError(projectCommentNotFoundMessage(id));
        return record;
      }),
      spyOn(projectCommentsService, 'updateProjectComment').mockImplementation(async () => record),
      spyOn(projectCommentsService, 'deleteProjectComment').mockImplementation(
        async () => undefined,
      ),
      spyOn(projectCommentsService, 'restoreProjectComment').mockImplementation(async () => record),
    );
  });

  afterAll(() => {
    for (const spy of spies) spy.mockRestore();
  });

  it('creates under the project of the path (201, snake_case)', async () => {
    const res = await app.request(collection, send('POST', { body: 'Sample' }));
    const body = (await res.json()) as { data: { project_id: string } };

    expect(res.status).toBe(201);
    expect(body.data.project_id).toBe(PARENT_ID);
    expect(parents).toEqual([PARENT_ID]);
  });

  it('rejects an invalid parent id or body (400) before the service', async () => {
    expect(
      (await app.request('/projects/not-a-uuid/comments', send('POST', { body: 'x' }))).status,
    ).toBe(400);
    expect((await app.request(collection, send('POST', {}))).status).toBe(400);
  });

  it("lists the project's rows with the cursor of the next page", async () => {
    const res = await app.request(`${collection}?per_page=10`);
    const body = (await res.json()) as { meta: unknown };

    expect(res.status).toBe(200);
    expect(body.meta).toEqual({ per_page: 10, next_cursor: 'bmV4dA' });
  });

  it('passes the cursor on; page, a column outside the allowlist or an unknown parameter is a 400', async () => {
    list.mockClear();
    expect((await app.request(`${collection}?sort=created_at&cursor=bmV4dA`)).status).toBe(200);
    expect(list.mock.calls[0]?.[1]).toEqual({
      perPage: 10,
      cursor: 'bmV4dA',
      sort: [{ field: 'createdAt', direction: 'asc' }],
    });

    for (const query of ['page=2', 'sort=body', 'project_id=x']) {
      expect((await app.request(`${collection}?${query}`)).status).toBe(400);
    }
  });

  it('gets by its own id, and a missing id is a 404', async () => {
    expect((await app.request(`/project-comments/${ID}`)).status).toBe(200);
    const res = await app.request(`/project-comments/${MISSING}`);
    const body = (await res.json()) as { error: { code: string } };

    expect(res.status).toBe(404);
    expect(body.error.code).toBe('ERR_NOT_FOUND');
  });

  it('updates, deletes and restores by its own id', async () => {
    expect(
      (await app.request(`/project-comments/${ID}`, send('PATCH', { body: 'Edited' }))).status,
    ).toBe(200);
    expect((await app.request(`/project-comments/${ID}`, { method: 'DELETE' })).status).toBe(200);
    expect((await app.request(`/project-comments/${ID}/restore`, { method: 'POST' })).status).toBe(
      200,
    );
  });
});
