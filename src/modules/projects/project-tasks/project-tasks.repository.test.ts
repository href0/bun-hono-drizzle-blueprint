import { beforeEach, describe, expect, it } from 'bun:test';
import { NotFoundError } from '../../../core/errors';
import { ProjectTasksRepository } from './project-tasks.repository';
import { asUser } from '../../../../test/helpers/signed-in';
import { createSqlRecorder } from '../../../../test/helpers/sql-recorder';

const ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';
const PARENT_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9a';
const OWNER = '0192f1d0-7c2e-7a51-9b3e-00000000000a';

describe('ProjectTasksRepository (Unit)', () => {
  const recorder = createSqlRecorder();
  const repository = new ProjectTasksRepository(recorder.txHost);

  beforeEach(() => {
    recorder.reset();
  });

  it('reads a live row only while its project is live and belongs to the signed-in user', async () => {
    expect(await asUser(OWNER, () => repository.findById(ID))).toBeNull();
    expect(recorder.statements.at(0)?.sql).toContain(
      'where ("project_tasks"."deleted_at" is null and exists (select 1 from "projects" where ("projects"."id" = "project_tasks"."project_id" and ("projects"."deleted_at" is null and ("projects"."owner_id" = $1)))) and "project_tasks"."id" = $2)',
    );
    expect(recorder.statements.at(0)?.params).toEqual([OWNER, ID, 1]);
  });

  it('creates under a live project of the owner only (locked first, rolled back otherwise)', async () => {
    let failure: unknown;
    try {
      await asUser(OWNER, () => repository.createForParent(PARENT_ID, { name: 'Sample' }));
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(NotFoundError);
    expect(recorder.statements.map((statement) => statement.sql)).toEqual([
      'BEGIN',
      expect.stringMatching(/^select .* from "projects" where .* for share$/) as string,
      'ROLLBACK',
    ]);
    expect(recorder.statements.at(1)?.params).toEqual([PARENT_ID, OWNER]);
  });

  it("lists the project's rows by the allowlist: sort and q on the page and the total", async () => {
    recorder.respondWith([[PARENT_ID]], [[PARENT_ID]], [], [[0]]);

    expect(
      await asUser(OWNER, () =>
        repository.findProjectTaskList(PARENT_ID, {
          page: 1,
          perPage: 10,
          sort: [{ field: 'name', direction: 'asc' }],
          q: 'sam',
        }),
      ),
    ).toEqual({ rows: [], total: 0 });
    const rowQueries = recorder.statements
      .map((statement) => statement.sql)
      .filter((sql) => !sql.startsWith('select "id" from "projects"'));
    expect(rowQueries.at(0)).toContain(
      '"project_tasks"."project_id" = $2 and "project_tasks"."name" ilike $3) order by "project_tasks"."name" asc, "project_tasks"."id" asc limit $4',
    );
    expect(rowQueries.at(1)).toStartWith('select count(*) from "project_tasks"');
  });

  // files:start
  it('counts and pages an export under the scope and filters of the list, newest first', async () => {
    const query = { format: 'csv', timezone: 'UTC', q: 'sam' } as const;
    recorder.respondWith([[PARENT_ID]], [[3]], [[PARENT_ID]], []);
    expect(await asUser(OWNER, () => repository.countProjectTaskExport(PARENT_ID, query))).toBe(3);
    expect(
      await asUser(OWNER, () => repository.findProjectTaskExportPage(PARENT_ID, query, undefined)),
    ).toEqual({ rows: [], nextCursor: null });
    const [count, page] = recorder.statements
      .filter((statement) => !statement.sql.startsWith('select "id" from "projects"'))
      .map((statement) => statement.sql);
    for (const sql of [count, page]) {
      expect(sql).toContain('"projects"."owner_id" = $');
      expect(sql).toContain('"project_tasks"."name" ilike $');
    }
    expect(page).toContain(
      'order by "project_tasks"."created_at" desc, "project_tasks"."id" desc limit $',
    );
  });
  // files:end
});
