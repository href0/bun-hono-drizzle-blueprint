import { beforeEach, describe, expect, it } from 'bun:test';
import { Temporal } from 'temporal-polyfill';
import { ProjectsRepository } from './projects.repository';
import { projects, type Project } from '../../database/schema';
import { asUser } from '../../../test/helpers/signed-in';
import { createSqlRecorder, rowOf } from '../../../test/helpers/sql-recorder';

const OWNER = '0192f1d0-7c2e-7a51-9b3e-00000000000a';

const COLUMNS =
  '"id", "name", "is_active", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "owner_id"';

describe('ProjectsRepository (Unit)', () => {
  const sample: Project = {
    id: '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e',
    name: 'Sample',
    isActive: true,
    createdAt: Temporal.Instant.from('2026-10-05T03:00:00Z'),
    updatedAt: Temporal.Instant.from('2026-10-05T03:00:00Z'),
    createdBy: 'system',
    updatedBy: 'system',
    deletedAt: null,
    ownerId: OWNER,
  };

  const recorder = createSqlRecorder();
  const repository = new ProjectsRepository(recorder.txHost);

  beforeEach(() => {
    recorder.reset();
  });

  it('reads live rows of the signed-in owner', async () => {
    recorder.respondWith([rowOf(projects, sample)]);

    expect(await asUser(OWNER, () => repository.findById(sample.id))).toEqual(sample);
    expect(recorder.statements).toEqual([
      {
        sql: `select ${COLUMNS} from "projects" where ("projects"."deleted_at" is null and ("projects"."owner_id" = $1) and "projects"."id" = $2) limit $3`,
        params: [OWNER, sample.id, 1],
      },
    ]);
  });

  it('creates rows of the signed-in owner, stamped with the actor', async () => {
    recorder.respondWith([rowOf(projects, sample)]);

    expect(await asUser(OWNER, () => repository.create({ name: sample.name }))).toEqual(sample);
    expect(recorder.statements.at(0)?.sql).toStartWith('insert into "projects"');
    expect(recorder.statements.at(0)?.params).toContain(`user:${OWNER}`);
    expect(recorder.statements.at(0)?.params).toContain(OWNER);
  });

  it('lists by the allowlist: sort, q and filters on the page and the total', async () => {
    recorder.respondWith([rowOf(projects, sample)], [[1]]);

    const result = await asUser(OWNER, () =>
      repository.findProjectList({
        page: 1,
        perPage: 10,
        sort: [{ field: 'name', direction: 'asc' }],
        q: 'sam',
        isActive: true,
      }),
    );

    expect(result).toEqual({ rows: [sample], total: 1 });
    const where = `where ("projects"."deleted_at" is null and ("projects"."owner_id" = $1) and ("projects"."name" ilike $2 and "projects"."is_active" = $3))`;
    expect(recorder.statements.map((statement) => statement.sql)).toEqual([
      `select ${COLUMNS} from "projects" ${where} order by "projects"."name" asc, "projects"."id" asc limit $4`,
      `select count(*) from "projects" ${where}`,
    ]);
    expect(recorder.statements.at(0)?.params).toEqual([OWNER, '%sam%', true, 10]);
  });
});
