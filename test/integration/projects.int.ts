import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import postgres, { type TransactionSql } from 'postgres';
import { createApp } from '../../src/app';
import { databaseConfig } from '../../src/config';
import { signAccessToken } from '../../src/core/security/jwt';
import { db, sqlClient } from '../../src/database/connection';
import { projectComments, projects } from '../../src/database/schema';
import { ProjectCommentsRepository } from '../../src/modules/projects/project-comments/project-comments.repository';
import { UsersRepository } from '../../src/modules/users/users.repository';
import { parseInstant } from '../../src/utils/datetime.util';
import { asActor, rejectionOf, unique } from '../helpers/integration';
import { asUser } from '../helpers/signed-in';
import { createSqlRecorder } from '../helpers/sql-recorder';

/**
 * Example module — projects belong to the user who created them (D108), through createApp() on a
 * real PostgreSQL: another user gets a 404 on every route of the project, its tasks, comments and
 * budget, although both hold every permission. The comments are the example of a cursor list
 * (D120). And migration 0012, which gives existing projects an owner.
 * Removed with the modules by `bun run setup <name>`.
 */

interface Caller {
  id: string;
  call: (method: string, path: string, body?: unknown) => Promise<Answer>;
}
interface Answer {
  status: number;
  data: { id: string; name: string } & Record<string, unknown>;
  list: { id: string }[];
  total: number | undefined;
  next: string | null | undefined;
}

interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Index Cond'?: string;
  'Actual Rows': number;
  Plans?: PlanNode[];
}
const nodesOf = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(nodesOf)];

// Every permission for everyone: what separates the two users is ownership alone, and a super admin
// does not see more on these routes (D109).
const app = createApp({
  permissionLookup: () => Promise.resolve({ superAdmin: true, permissions: [] }),
});

const signUp = async (): Promise<Caller> => {
  const user = await asActor(() =>
    new UsersRepository().create({
      email: `${unique('owner')}@example.com`,
      fullName: 'Project Owner',
      passwordHash: 'not-a-real-hash',
    }),
  );
  const { token } = await signAccessToken({ userId: user.id });
  return {
    id: user.id,
    call: async (method, path, body) => {
      const res = await app.request(`/api/v1${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = (await res.json()) as {
        data: unknown;
        meta?: { total_items?: number; next_cursor?: string | null };
      };
      return {
        status: res.status,
        data: json.data as Answer['data'],
        list: json.data as Answer['list'],
        total: json.meta?.total_items,
        next: json.meta?.next_cursor,
      };
    },
  };
};

describe('projects belong to their owner (D108)', () => {
  let ada: Caller;
  let bob: Caller;

  beforeAll(async () => {
    ada = await signUp();
    bob = await signUp();
  });

  /** A project of ada with a task, a comment and a budget. */
  const adasProject = async () => {
    const project = (await ada.call('POST', '/projects', { name: unique('project') })).data.id;
    const task = (await ada.call('POST', `/projects/${project}/tasks`, { name: 'Task' })).data.id;
    const budget = (await ada.call('PUT', `/projects/${project}/budget`, { name: 'Q1' })).data.id;
    const comment = (await ada.call('POST', `/projects/${project}/comments`, { body: 'Hello' }))
      .data.id;
    return { project, task, budget, comment };
  };

  it('another user gets a 404 on every route of the project and its dependents', async () => {
    const { project, task, budget, comment } = await adasProject();
    const routes: [string, string, unknown?][] = [
      ['GET', `/projects/${project}`],
      ['PATCH', `/projects/${project}`, { name: 'taken' }],
      ['DELETE', `/projects/${project}`],
      ['GET', `/projects/${project}/tasks`],
      ['POST', `/projects/${project}/tasks`, { name: 'taken' }],
      ['GET', `/project-tasks/${task}`],
      ['PATCH', `/project-tasks/${task}`, { name: 'taken' }],
      ['DELETE', `/project-tasks/${task}`],
      ['GET', `/projects/${project}/comments`],
      ['POST', `/projects/${project}/comments`, { body: 'taken' }],
      ['GET', `/project-comments/${comment}`],
      ['PATCH', `/project-comments/${comment}`, { body: 'taken' }],
      ['DELETE', `/project-comments/${comment}`],
      ['GET', `/projects/${project}/budget`],
      ['PUT', `/projects/${project}/budget`, { name: 'taken' }],
      ['DELETE', `/projects/${project}/budget`],
      ['GET', `/project-budgets/${budget}`],
    ];
    for (const [method, path, body] of routes) {
      expect([method, path, (await bob.call(method, path, body)).status]).toEqual([
        method,
        path,
        404,
      ]);
    }

    // Restoring: the rows are deleted by their owner first, and stay deleted.
    await ada.call('DELETE', `/project-tasks/${task}`);
    await ada.call('DELETE', `/project-comments/${comment}`);
    await ada.call('DELETE', `/projects/${project}/budget`);
    expect((await bob.call('POST', `/project-tasks/${task}/restore`)).status).toBe(404);
    expect((await bob.call('POST', `/project-comments/${comment}/restore`)).status).toBe(404);
    expect((await bob.call('POST', `/project-budgets/${budget}/restore`)).status).toBe(404);
    expect((await ada.call('POST', `/project-tasks/${task}/restore`)).status).toBe(200);
    expect((await ada.call('POST', `/project-comments/${comment}/restore`)).status).toBe(200);
    expect((await ada.call('POST', `/project-budgets/${budget}/restore`)).status).toBe(200);
    await ada.call('DELETE', `/projects/${project}`);
    expect((await bob.call('POST', `/projects/${project}/restore`)).status).toBe(404);
    expect((await ada.call('POST', `/projects/${project}/restore`)).status).toBe(200);

    // Nothing of what bob tried was written.
    expect((await ada.call('GET', `/project-tasks/${task}`)).data.name).toBe('Task');
    expect((await ada.call('GET', `/project-comments/${comment}`)).data['body']).toBe('Hello');
    expect((await ada.call('GET', `/projects/${project}/budget`)).data.name).toBe('Q1');
  });

  it('the list and its total hold the caller’s own projects only', async () => {
    const [first, second] = [await signUp(), await signUp()];
    const own = (await first.call('POST', '/projects', { name: 'one' })).data.id;
    await second.call('POST', '/projects', { name: 'two' });
    await second.call('POST', '/projects', { name: 'three' });

    const page = await first.call('GET', '/projects');
    expect(page.list.map((row) => row.id)).toEqual([own]);
    expect(page.total).toBe(1);
    expect((await second.call('GET', '/projects')).total).toBe(2);
  });

  it('an owner in the body is never stored, and the answer does not name the owner', async () => {
    const created = await ada.call('POST', '/projects', { name: 'mine', owner_id: bob.id });
    expect(created.status).toBe(201);
    await ada.call('PATCH', `/projects/${created.data.id}`, { name: 'still', owner_id: bob.id });

    const [stored] = await db.select().from(projects).where(eq(projects.id, created.data.id));
    expect(stored).toMatchObject({ name: 'still', ownerId: ada.id });
    expect(Object.keys(created.data)).not.toContain('owner_id');
  });
});

describe('the amount of a budget is an exact decimal (D113)', () => {
  it('is stored and answered digit by digit, kept when left out and cleared by null', async () => {
    const ada = await signUp();
    const project = (await ada.call('POST', '/projects', { name: unique('money') })).data.id;
    const save = (body: object): Promise<Answer> =>
      ada.call('PUT', `/projects/${project}/budget`, { name: 'Q1', ...body });

    expect((await save({})).data.amount).toBeNull();
    expect((await save({ amount: '9999999999999.9' })).data.amount).toBe('9999999999999.90');
    expect((await save({ name: 'Q2' })).data).toMatchObject({
      name: 'Q2',
      amount: '9999999999999.90',
    });
    expect((await save({ amount: '-1' })).status).toBe(400);
    expect((await ada.call('GET', `/projects/${project}/budget`)).data.amount).toBe(
      '9999999999999.90',
    );
    expect((await save({ amount: null })).data.amount).toBeNull();
  });
});

describe('the comments of a project are a cursor list (D120)', () => {
  let ada: Caller;
  let project: string;
  let path: string;
  beforeAll(async () => {
    ada = await signUp();
    project = (await ada.call('POST', '/projects', { name: unique('comments') })).data.id;
    path = `/projects/${project}/comments`;
  });

  /** Comments at these moments of one second, given as its fraction. */
  const comments = async (fractions: string[]): Promise<void> => {
    await db.insert(projectComments).values(
      fractions.map((fraction) => ({
        projectId: project,
        body: fraction,
        createdAt: parseInstant(`2026-10-05T03:00:00.${fraction}Z`),
        createdBy: 'system',
        updatedBy: 'system',
      })),
    );
  };
  const inOrder = async (): Promise<string[]> =>
    (
      await db
        .select({ id: projectComments.id })
        .from(projectComments)
        .where(and(eq(projectComments.projectId, project), sql`deleted_at is null`))
        .orderBy(sql`created_at desc, id desc`)
    ).map((row) => row.id);

  it('repeats and skips nothing while comments arrive, also within one microsecond', async () => {
    await comments(['000001', '000001', '000001', '000002', '000999', '001', '5']);
    const before = await inOrder();

    const seen: string[] = [];
    let next: string | null | undefined;
    while (next !== null) {
      const page = await ada.call('GET', `${path}?per_page=2${next ? `&cursor=${next}` : ''}`);
      expect(page.status).toBe(200);
      seen.push(...page.list.map((row) => row.id));
      next = page.next;
      // Newer than everything read so far: `?page=2` would now repeat a row.
      await ada.call('POST', path, { body: 'in between' });
    }
    expect(seen).toEqual(before);
  });

  it('a filter holds on every page, and a deleted comment is on none', async () => {
    const range = 'created_from=2026-10-05T03:00:00Z&created_to=2026-10-05T03:00:00.002Z';
    const all = await ada.call('GET', `${path}?${range}`);
    expect(all.list).toHaveLength(6);
    expect(all.next).toBeNull();
    const first = await ada.call('GET', `${path}?per_page=3&${range}`);
    await ada.call('DELETE', `/project-comments/${all.list[4]?.id ?? ''}`);
    const second = await ada.call('GET', `${path}?per_page=3&${range}&cursor=${first.next ?? ''}`);
    expect(second.list).toEqual([all.list[3], all.list[5]]);
  });

  it('a broken cursor, or one of the other direction, is a 400', async () => {
    const { next } = await ada.call('GET', `${path}?per_page=1`);
    for (const query of ['cursor=nope', `cursor=${next ?? ''}&sort=created_at`, 'page=2']) {
      expect([query, (await ada.call('GET', `${path}?${query}`)).status]).toEqual([query, 400]);
    }
    expect((await ada.call('GET', `${path}?cursor=${next ?? ''}&sort=-created_at`)).status).toBe(
      200,
    );
  });

  it('a cursor of somebody else opens nothing: the project stays a 404', async () => {
    const { next } = await ada.call('GET', `${path}?per_page=1`);
    const bob = await signUp();
    expect((await bob.call('GET', `${path}?cursor=${next ?? ''}`)).status).toBe(404);
  });

  it('a page deep in the list reads its own rows from the index, not the ones before it', async () => {
    await sqlClient`
      insert into project_comments (id, project_id, body, created_at, created_by, updated_by)
      select gen_random_uuid(), ${project}, 'bulk', timestamptz '2026-01-01' + n * interval '1 second', 'system', 'system'
      from generate_series(1, 20000) n`;
    await sqlClient`analyze project_comments`;
    const start = Buffer.from(
      JSON.stringify(['-created_at,id', '2026-01-01T01:00:00Z', project]),
    ).toString('base64url');

    // The statement of the repository itself, recorded and then explained on the real table.
    const recorder = createSqlRecorder();
    recorder.respondWith([[project]]);
    await asUser(ada.id, () =>
      new ProjectCommentsRepository(recorder.txHost).findProjectCommentList(project, {
        perPage: 20,
        cursor: start,
      }),
    );
    const { sql: statement, params } = recorder.statements.at(1) ?? { sql: '', params: [] };
    const [plan] = await sqlClient.unsafe<{ 'QUERY PLAN': [{ Plan: PlanNode }] }[]>(
      `explain (analyze, format json) ${statement}`,
      params as never[],
    );
    const nodes = nodesOf(plan['QUERY PLAN'][0].Plan);
    const read = nodes.filter((node) => node['Relation Name'] === 'project_comments');
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({
      'Index Name': 'project_comments_project_created_idx',
      'Actual Rows': 21,
    });
    expect(read[0]['Index Cond']).toContain('ROW(created_at, id) <');
    expect(nodes.map((node) => node['Node Type'])).not.toContain('Sort');
  });
});

const MIGRATION = 'drizzle/0012_project_owner.sql';

class Rollback extends Error {}

/** What PostgreSQL told the client: the only text of a stopped migration that is printed (D86). */
const notices: string[] = [];
const migrator = postgres(databaseConfig.DATABASE_URL, {
  max: 1,
  onnotice: (notice) => notices.push(`${notice.severity}: ${notice.message}`),
});
afterAll(() => migrator.end());

/** Runs `fn` on the table as it was before 0012, then rolls everything back. */
const beforeOwners = async (fn: (sql: TransactionSql) => Promise<void>): Promise<void> => {
  notices.length = 0;
  const error = await rejectionOf(
    migrator.begin(async (sql) => {
      await sql.unsafe('alter table projects drop column owner_id');
      await sql.unsafe('delete from project_tasks');
      await sql.unsafe('delete from project_budgets');
      // files:start
      await sql.unsafe('delete from project_attachments');
      // files:end
      await sql.unsafe('delete from project_comments');
      await sql.unsafe('delete from projects');
      await fn(sql);
      throw new Rollback();
    }),
  );
  if (!(error instanceof Rollback)) throw error;
};

const migrateOwners = async (sql: TransactionSql): Promise<void> => {
  for (const statement of readFileSync(MIGRATION, 'utf-8').split('--> statement-breakpoint')) {
    await sql.unsafe(statement);
  }
};

const insertProject = async (sql: TransactionSql, createdBy: string): Promise<string> => {
  const id = Bun.randomUUIDv7();
  await sql`
    insert into projects (id, name, created_by, updated_by, deleted_at)
    values (${id}, 'Old', ${createdBy}, ${createdBy}, now())`;
  return id;
};

const ownerOf = async (sql: TransactionSql, id: string): Promise<string | undefined> =>
  (await sql<{ owner_id: string }[]>`select owner_id from projects where id = ${id}`).at(0)
    ?.owner_id;

// The boilerplate's history: `bun run setup` regenerates the migrations from scratch.
describe.skipIf(!existsSync(MIGRATION))('migration 0012: an owner for existing projects', () => {
  it('gives every project, deleted ones included, to the user who created it', async () => {
    const [ada, bob] = [await signUp(), await signUp()];
    await beforeOwners(async (sql) => {
      const adas = await insertProject(sql, `user:${ada.id}`);
      const bobs = await insertProject(sql, `user:${bob.id}`);

      await migrateOwners(sql);

      expect(await ownerOf(sql, adas)).toBe(ada.id);
      expect(await ownerOf(sql, bobs)).toBe(bob.id);
      // From here on the database itself refuses a project without an owner, or of an unknown one.
      for (const [owner, state] of [
        [null, '23502'],
        [Bun.randomUUIDv7(), '23503'],
      ] as const) {
        const refused = await rejectionOf(
          sql.savepoint(
            (nested) => nested`
              insert into projects (id, name, created_by, updated_by, owner_id)
              values (${Bun.randomUUIDv7()}, 'New', 'system', 'system', ${owner})`,
          ),
        );
        expect((refused as { code?: string }).code).toBe(state);
      }
    });
  });

  it('stops and names the projects no existing user created', async () => {
    await beforeOwners(async (sql) => {
      const orphan = await insertProject(sql, 'system');
      await insertProject(sql, `user:${Bun.randomUUIDv7()}`);

      const error = (await rejectionOf(migrateOwners(sql))) as Error;

      expect(error.message).toStartWith('2 project(s) have no owner');
      expect(error.message).toContain(`${orphan} (created_by system)`);
      expect(notices).toEqual([`WARNING: ${error.message}`]);
    });
  });

  it('goes on once the developer chose the owner, as the message says', async () => {
    const ada = await signUp();
    await beforeOwners(async (sql) => {
      const orphan = await insertProject(sql, 'system');
      await sql.unsafe('ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_id uuid');
      await sql.unsafe(`UPDATE projects SET owner_id = '${ada.id}' WHERE id = '${orphan}'`);

      await migrateOwners(sql);

      expect(await ownerOf(sql, orphan)).toBe(ada.id);
    });
  });

  it('runs on an empty table', async () => {
    await beforeOwners(migrateOwners);
  });
});
