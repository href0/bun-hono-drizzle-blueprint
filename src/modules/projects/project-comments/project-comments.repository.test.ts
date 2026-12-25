import { beforeEach, describe, expect, it } from 'bun:test';
import { Temporal } from 'temporal-polyfill';
import { NotFoundError } from '../../../core/errors';
import { ProjectCommentsRepository } from './project-comments.repository';
import { asUser } from '../../../../test/helpers/signed-in';
import { createSqlRecorder } from '../../../../test/helpers/sql-recorder';

const ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e';
const PARENT_ID = '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9a';
const OWNER = '0192f1d0-7c2e-7a51-9b3e-00000000000a';

describe('ProjectCommentsRepository (Unit)', () => {
  const recorder = createSqlRecorder();
  const repository = new ProjectCommentsRepository(recorder.txHost);

  beforeEach(() => {
    recorder.reset();
  });

  it('reads a live row only while its project is live and belongs to the signed-in user', async () => {
    expect(await asUser(OWNER, () => repository.findById(ID))).toBeNull();
    expect(recorder.statements.at(0)?.sql).toContain(
      'where ("project_comments"."deleted_at" is null and exists (select 1 from "projects" where ("projects"."id" = "project_comments"."project_id" and ("projects"."deleted_at" is null and ("projects"."owner_id" = $1)))) and "project_comments"."id" = $2)',
    );
    expect(recorder.statements.at(0)?.params).toEqual([OWNER, ID, 1]);
  });

  it('creates under a live project of the owner only (locked first, rolled back otherwise)', async () => {
    let failure: unknown;
    try {
      await asUser(OWNER, () => repository.createForParent(PARENT_ID, { body: 'Sample' }));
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

  it("lists the project's rows newest first, within the filters, without a total", async () => {
    recorder.respondWith([[PARENT_ID]]);

    expect(
      await asUser(OWNER, () =>
        repository.findProjectCommentList(PARENT_ID, {
          perPage: 10,
          createdFrom: Temporal.Instant.from('2026-10-01T00:00:00Z'),
        }),
      ),
    ).toEqual({ rows: [], nextCursor: null });
    expect(recorder.statements).toHaveLength(2);
    expect(recorder.statements.at(1)?.sql).toEndWith(
      '"project_comments"."project_id" = $2 and ("project_comments"."created_at" >= $3)) order by "project_comments"."created_at" desc, "project_comments"."id" desc limit $4',
    );
    expect(recorder.statements.at(1)?.params).toEqual([
      OWNER,
      PARENT_ID,
      '2026-10-01T00:00:00Z',
      11,
    ]);
  });
});
