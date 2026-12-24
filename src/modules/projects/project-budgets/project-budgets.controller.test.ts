import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { signedIn } from '../../../../test/helpers/signed-in';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import { NotFoundError } from '../../../core/errors';
import { globalErrorHandler, requestContextMiddleware } from '../../../core/middlewares';
import type { ProjectBudget } from '../../../database/schema';
import {
  projectBudgetMissingMessage,
  projectBudgetNotFoundMessage,
} from './project-budgets.messages';
import { projectBudgetsParentRouter, projectBudgetsRouter } from './project-budgets.routes';
import { projectBudgetsService } from './project-budgets.service';

const ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';
const MISSING = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9f';
const PARENT_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9a';
const EMPTY_PARENT = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9c';

const record: ProjectBudget = {
  id: ID,
  projectId: PARENT_ID,
  name: 'Sample',
  amount: '1250.00',
  createdAt: Temporal.Instant.from('2026-10-05T03:00:00Z'),
  updatedAt: Temporal.Instant.from('2026-10-05T03:00:00Z'),
  createdBy: 'system',
  updatedBy: 'system',
  deletedAt: null,
};

const app = new Hono();
app.use('*', requestContextMiddleware());
app.use('*', signedIn());
app.route('/projects/:projectId/budget', projectBudgetsParentRouter);
app.route('/project-budgets', projectBudgetsRouter);
app.onError(globalErrorHandler);

const section = (parentId: string): string => `/projects/${parentId}/budget`;

const send = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

describe('ProjectBudgetsController (through its routes)', () => {
  const spies: { mockRestore: () => void }[] = [];

  beforeAll(() => {
    spies.push(
      spyOn(projectBudgetsService, 'getProjectBudget').mockImplementation(async (parentId) => {
        if (parentId !== PARENT_ID) throw new NotFoundError(projectBudgetMissingMessage(parentId));
        return record;
      }),
      spyOn(projectBudgetsService, 'saveProjectBudget').mockImplementation(async (parentId) => ({
        row: record,
        created: parentId === EMPTY_PARENT,
      })),
      spyOn(projectBudgetsService, 'deleteProjectBudget').mockImplementation(async () => undefined),
      spyOn(projectBudgetsService, 'getProjectBudgetById').mockImplementation(async (id) => {
        if (id !== ID) throw new NotFoundError(projectBudgetNotFoundMessage(id));
        return record;
      }),
      spyOn(projectBudgetsService, 'restoreProjectBudget').mockImplementation(async () => record),
    );
  });

  afterAll(() => {
    for (const spy of spies) spy.mockRestore();
  });

  it("gets the project's projectBudget (snake_case), 404 while there is none", async () => {
    const res = await app.request(section(PARENT_ID));
    const body = (await res.json()) as { data: { project_id: string } };

    expect(res.status).toBe(200);
    expect(body.data.project_id).toBe(PARENT_ID);
    expect((await app.request(section(EMPTY_PARENT))).status).toBe(404);
  });

  it('PUT creates (201) the first time and updates (200) afterwards', async () => {
    expect((await app.request(section(EMPTY_PARENT), send('PUT', { name: 'Sample' }))).status).toBe(
      201,
    );
    expect((await app.request(section(PARENT_ID), send('PUT', { name: 'Sample' }))).status).toBe(
      200,
    );
  });

  it('rejects an invalid parent id or body (400) before the service', async () => {
    expect((await app.request('/projects/not-a-uuid/budget')).status).toBe(400);
    expect((await app.request(section(PARENT_ID), send('PUT', {}))).status).toBe(400);
  });

  it('names the field of an amount the column would round, cannot hold or refuses', async () => {
    for (const amount of ['0.005', '10000000000000', '-1', 12.5]) {
      const res = await app.request(section(PARENT_ID), send('PUT', { name: 'Sample', amount }));
      const body = (await res.json()) as { error: { details: { field: string }[] } };

      expect([amount, res.status]).toEqual([amount, 400]);
      expect(body.error.details.map(({ field }) => field)).toEqual(['amount']);
    }
  });

  it('deletes under the parent, gets and restores by its own id', async () => {
    expect((await app.request(section(PARENT_ID), { method: 'DELETE' })).status).toBe(200);
    expect((await app.request(`/project-budgets/${ID}`)).status).toBe(200);
    expect((await app.request(`/project-budgets/${MISSING}`)).status).toBe(404);
    expect((await app.request(`/project-budgets/${ID}/restore`, { method: 'POST' })).status).toBe(
      200,
    );
  });
});
