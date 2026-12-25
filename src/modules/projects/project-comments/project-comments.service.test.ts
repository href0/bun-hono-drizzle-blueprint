import { describe, expect, it } from 'bun:test';
import { Temporal } from 'temporal-polyfill';
import { NotFoundError } from '../../../core/errors';
import type { ProjectComment } from '../../../database/schema';
import type { ProjectCommentsRepository } from './project-comments.repository';
import { ProjectCommentsService } from './project-comments.service';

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

const rejectionOf = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
};

/** A repository that knows exactly one live row (`ID`) and records what it was asked. */
const fakeRepository = (calls: unknown[][]): ProjectCommentsRepository =>
  ({
    createForParent: async (parentId: string, values: unknown) => {
      calls.push(['createForParent', parentId, values]);
      return record;
    },
    findProjectCommentList: async (parentId: string, query: unknown) => {
      calls.push(['findProjectCommentList', parentId, query]);
      return { rows: [record], nextCursor: 'next' };
    },
    findById: async (id: string) => (id === ID ? record : null),
    updateById: async (id: string, values: Partial<ProjectComment>) => {
      calls.push(['updateById', id, values]);
      return id === ID ? { ...record, ...values } : null;
    },
    softDeleteById: async (id: string) => (id === ID ? record : null),
    restoreById: async (id: string) => (id === ID ? record : null),
  }) as unknown as ProjectCommentsRepository;

describe('ProjectCommentsService (Unit)', () => {
  it('creates under the project from the path', async () => {
    const calls: unknown[][] = [];
    const service = new ProjectCommentsService(fakeRepository(calls));

    expect(await service.createProjectComment(PARENT_ID, { body: 'Sample' })).toBe(record);
    expect(calls).toEqual([['createForParent', PARENT_ID, { body: 'Sample' }]]);
  });

  it("lists a page of the project's rows with the cursor of the next one", async () => {
    const calls: unknown[][] = [];
    const service = new ProjectCommentsService(fakeRepository(calls));

    const query = { perPage: 10, cursor: 'this' };
    expect(await service.listProjectComments(PARENT_ID, query)).toEqual({
      records: [record],
      nextCursor: 'next',
    });
    expect(calls).toEqual([['findProjectCommentList', PARENT_ID, query]]);
  });

  it('finds, updates, deletes and restores by id; each is a NotFoundError for a missing row', async () => {
    const calls: unknown[][] = [];
    const service = new ProjectCommentsService(fakeRepository(calls));

    expect(await service.getProjectCommentById(ID)).toBe(record);
    expect((await service.updateProjectComment(ID, { body: 'Edited' })).body).toBe('Edited');
    expect(calls).toContainEqual(['updateById', ID, { body: 'Edited' }]);
    await service.deleteProjectComment(ID);
    expect(await service.restoreProjectComment(ID)).toBe(record);
    for (const attempt of [
      service.getProjectCommentById(MISSING),
      service.updateProjectComment(MISSING, { body: 'x' }),
      service.deleteProjectComment(MISSING),
      service.restoreProjectComment(MISSING),
    ]) {
      expect(await rejectionOf(attempt)).toBeInstanceOf(NotFoundError);
    }
  });
});
