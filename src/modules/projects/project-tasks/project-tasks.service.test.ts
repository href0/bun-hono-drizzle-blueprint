import { describe, expect, it } from 'bun:test';
import { Temporal } from 'temporal-polyfill';
import { NotFoundError } from '../../../core/errors';
import type { ProjectTask } from '../../../database/schema';
import type { ProjectTasksRepository } from './project-tasks.repository';
import { ProjectTasksService } from './project-tasks.service';
// files:start
import { openXlsx, saveXlsx } from 'hucre/xlsx';
import { inPieces } from '../../../../test/helpers/sample-files';
// files:end

const ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';
const MISSING = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9f';
const PARENT_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9a';

const record: ProjectTask = {
  id: ID,
  projectId: PARENT_ID,
  name: 'Sample',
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
const fakeRepository = (calls: unknown[][]): ProjectTasksRepository =>
  ({
    createForParent: async (parentId: string, values: unknown) => {
      calls.push(['createForParent', parentId, values]);
      return record;
    },
    findProjectTaskList: async (parentId: string, query: unknown) => {
      calls.push(['findProjectTaskList', parentId, query]);
      return { rows: [record], total: 1 };
    },
    findById: async (id: string) => (id === ID ? record : null),
    updateById: async (id: string, values: Partial<ProjectTask>) => {
      calls.push(['updateById', id, values]);
      return id === ID ? { ...record, ...values } : null;
    },
    softDeleteById: async (id: string) => (id === ID ? record : null),
    restoreById: async (id: string) => (id === ID ? record : null),
  }) as unknown as ProjectTasksRepository;

describe('ProjectTasksService (Unit)', () => {
  it('creates under the project from the path', async () => {
    const calls: unknown[][] = [];
    const service = new ProjectTasksService(fakeRepository(calls));

    expect(await service.createProjectTask(PARENT_ID, { name: 'Sample' })).toBe(record);
    expect(calls).toEqual([['createForParent', PARENT_ID, { name: 'Sample' }]]);
  });

  it("lists a page of the project's rows with the total", async () => {
    const calls: unknown[][] = [];
    const service = new ProjectTasksService(fakeRepository(calls));

    const query = { page: 2, perPage: 10, q: 'sam' };
    expect(await service.listProjectTasks(PARENT_ID, query)).toEqual({
      records: [record],
      total: 1,
    });
    expect(calls).toEqual([['findProjectTaskList', PARENT_ID, query]]);
  });

  it('finds, updates, deletes and restores by id; each is a NotFoundError for a missing row', async () => {
    const calls: unknown[][] = [];
    const service = new ProjectTasksService(fakeRepository(calls));

    expect(await service.getProjectTaskById(ID)).toBe(record);
    expect((await service.updateProjectTask(ID, { name: 'Renamed' })).name).toBe('Renamed');
    expect(calls).toContainEqual(['updateById', ID, { name: 'Renamed' }]);
    await service.deleteProjectTask(ID);
    expect(await service.restoreProjectTask(ID)).toBe(record);
    for (const attempt of [
      service.getProjectTaskById(MISSING),
      service.updateProjectTask(MISSING, { name: 'x' }),
      service.deleteProjectTask(MISSING),
      service.restoreProjectTask(MISSING),
    ]) {
      expect(await rejectionOf(attempt)).toBeInstanceOf(NotFoundError);
    }
  });
});

// files:start
describe('ProjectTasksService export', () => {
  const query = { format: 'csv', timezone: 'UTC', q: 'sam' } as const;
  const repositoryCounting = (total: number, calls: unknown[][]): ProjectTasksRepository =>
    ({
      countProjectTaskExport: (parentId: string, asked: unknown) => {
        calls.push(['count', parentId, asked]);
        return Promise.resolve(total);
      },
      findProjectTaskExportPage: (parentId: string, asked: unknown, cursor: unknown) => {
        calls.push(['page', parentId, asked, cursor]);
        return Promise.resolve({ rows: [record], nextCursor: null });
      },
    }) as unknown as ProjectTasksRepository;

  it('counts under the filters first, and reads pages only while the file is sent', async () => {
    const calls: unknown[][] = [];
    const download = await new ProjectTasksService(repositoryCounting(1, calls)).exportProjectTasks(
      PARENT_ID,
      query,
    );
    expect(calls).toEqual([['count', PARENT_ID, query]]);
    expect(download.fileName).toBe('project-tasks.csv');
    const text = await new Response(download.stream()).text();
    expect(text).toContain(`${ID},Sample,2026-10-05 03:00:00,2026-10-05 03:00:00\r\n`);
    expect(calls.at(-1)).toEqual(['page', PARENT_ID, query, undefined]);
  });

  it('more rows than FILES_EXPORT_MAX_ROWS is a 400 before anything is read', async () => {
    const calls: unknown[][] = [];
    const service = new ProjectTasksService(repositoryCounting(100_001, calls));
    expect(await rejectionOf(service.exportProjectTasks(PARENT_ID, query))).toMatchObject({
      statusCode: 400,
      errorCode: 'ERR_FILE_EXPORT_TOO_MANY_ROWS',
    });
    expect(calls).toHaveLength(1);
  });
});

/** The request of an import, with the workbook as its body. */
const uploadOf = (body: ReadableStream<Uint8Array>): Request =>
  new Request('http://localhost/import', { method: 'POST', body, duplex: 'half' } as RequestInit);

describe('ProjectTasksService import', () => {
  const importingRepository = (calls: unknown[][], visible = true): ProjectTasksRepository =>
    ({
      countForParent: (parentId: string) => {
        calls.push(['count', parentId]);
        return visible ? Promise.resolve(0) : Promise.reject(new NotFoundError());
      },
      createManyForParent: (parentId: string, inputs: unknown[]) => {
        calls.push(['createMany', parentId, inputs]);
        return Promise.resolve(inputs.map(() => record));
      },
    }) as unknown as ProjectTasksRepository;

  it('the template, filled in, is checked like a POST and stored in one go', async () => {
    const calls: unknown[][] = [];
    const service = new ProjectTasksService(importingRepository(calls));
    const template = await service.importTemplate(PARENT_ID);
    expect(template.fileName).toBe('project-tasks-import.xlsx');
    const workbook = await openXlsx(
      new Uint8Array(await new Response(template.stream()).arrayBuffer()),
    );
    workbook.sheets[0].rows.push(['Tugas A'], ['Tugas B']);

    const count = await service.importProjectTasks(
      PARENT_ID,
      uploadOf(inPieces(await saveXlsx(workbook))),
    );
    expect(count).toBe(2);
    expect(calls).toEqual([
      ['count', PARENT_ID],
      ['count', PARENT_ID],
      ['createMany', PARENT_ID, [{ name: 'Tugas A' }, { name: 'Tugas B' }]],
    ]);
  });

  it("a project that is not the caller's is a 404 before the file is read", async () => {
    const calls: unknown[][] = [];
    let read = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull: () => {
          read = true;
        },
      },
      // Nothing is pulled before somebody reads.
      { highWaterMark: 0 },
    );
    const service = new ProjectTasksService(importingRepository(calls, false));
    expect(await rejectionOf(service.importProjectTasks(PARENT_ID, uploadOf(body)))).toBeInstanceOf(
      NotFoundError,
    );
    expect(await rejectionOf(service.importTemplate(PARENT_ID))).toBeInstanceOf(NotFoundError);
    expect(read).toBe(false);
  });
});
// files:end
