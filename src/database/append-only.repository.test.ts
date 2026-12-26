import { beforeEach, describe, expect, it } from 'bun:test';
import { asc, eq, sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { InternalServerError } from '../core/errors';
import { createSqlRecorder, rowOf } from '../../test/helpers/sql-recorder';
import {
  TestActivitiesRepository,
  TestEventsRepository,
  testActivities,
  testEvents,
} from '../../test/helpers/repository-fixtures';
import { asUser } from '../../test/helpers/signed-in';

const EVENT = {
  id: 7,
  kind: 'login',
  createdAt: Temporal.Instant.from('2026-10-05T03:00:00Z'),
  updatedAt: Temporal.Instant.from('2026-10-05T03:00:00Z'),
};

describe('AppendOnlyRepository', () => {
  const recorder = createSqlRecorder();
  const events = new TestEventsRepository(recorder.txHost);

  beforeEach(() => {
    recorder.reset();
  });

  it('append inserts and returns the row (id and timestamps from the database)', async () => {
    recorder.respondWith([rowOf(testEvents, EVENT)]);

    expect(await events.append({ kind: 'login' })).toEqual(EVENT);
    expect(recorder.statements.at(0)).toEqual({
      sql: 'insert into "test_events" ("id", "kind", "created_at", "updated_at") values (default, $1, default, default) returning "id", "kind", "created_at", "updated_at"',
      params: ['login'],
    });
  });

  it('append throws when INSERT … RETURNING yields no row', async () => {
    await expect(events.append({ kind: 'login' })).rejects.toBeInstanceOf(InternalServerError);
  });

  it('appendMany (D122) inserts every record in one transaction', async () => {
    recorder.respondWith([
      [1, 'login', '2026-10-05T03:00:00Z', '2026-10-05T03:00:00Z'],
      [2, 'logout', '2026-10-05T03:00:00Z', '2026-10-05T03:00:00Z'],
    ]);

    const rows = await events.appendMany([{ kind: 'login' }, { kind: 'logout' }]);

    expect(rows.map((row) => [row.id, row.kind])).toEqual([
      [1, 'login'],
      [2, 'logout'],
    ]);
    expect(recorder.statements.map((statement) => statement.params)).toEqual([
      [],
      ['login', 'logout'],
      [],
    ]);
  });

  it('findPage lists newest first by default, with an optional filter', async () => {
    await events.findPage({ page: 2, perPage: 10, where: eq(testEvents.kind, 'login') });

    expect(recorder.statements.at(0)).toEqual({
      sql: 'select "id", "kind", "created_at", "updated_at" from "test_events" where "test_events"."kind" = $1 order by "test_events"."id" desc limit $2 offset $3',
      params: ['login', 10, 10],
    });
  });

  it('findPage accepts another order', async () => {
    await events.findPage({ page: 1, perPage: 5, orderBy: [asc(testEvents.createdAt)] });

    expect(recorder.statements.at(0)?.sql).toContain('order by "test_events"."created_at" asc');
  });

  it('count, with and without a filter', async () => {
    recorder.respondWith([[3]]);

    expect(await events.count(eq(testEvents.kind, 'login'))).toBe(3);
    expect(await events.count()).toBe(0);
    expect(recorder.statements.map((statement) => statement.sql)).toEqual([
      'select count(*) from "test_events" where "test_events"."kind" = $1',
      'select count(*) from "test_events"',
    ]);
  });

  it('findList (D41) sorts by the allowlist, ends with id, and counts under the same filter', async () => {
    recorder.respondWith([], [[0]]);

    await events.findList(
      { page: 1, perPage: 20, sort: [{ field: 'kind', direction: 'asc' }], q: 'log' },
      { sort: { kind: testEvents.kind }, search: [testEvents.kind] },
      eq(testEvents.kind, 'login'),
    );

    const where = 'where ("test_events"."kind" ilike $1 and "test_events"."kind" = $2)';
    expect(recorder.statements.map((statement) => statement.sql)).toEqual([
      `select "id", "kind", "created_at", "updated_at" from "test_events" ${where} order by "test_events"."kind" asc, "test_events"."id" asc limit $3`,
      `select count(*) from "test_events" ${where}`,
    ]);
  });

  it('findCursorList (D120) goes on after the id of the cursor by default', async () => {
    recorder.respondWith([rowOf(testEvents, EVENT), rowOf(testEvents, { ...EVENT, id: 6 })]);
    const columns = { sort: { createdAt: testEvents.createdAt } };
    const { rows, nextCursor } = await events.findCursorList({ perPage: 1 }, columns);
    await events.findCursorList(
      { perPage: 1, cursor: nextCursor ?? '' },
      columns,
      eq(testEvents.kind, 'login'),
    );

    expect(rows).toEqual([EVENT]);
    expect(recorder.statements.at(1)).toEqual({
      sql: 'select "id", "kind", "created_at", "updated_at" from "test_events" where (("test_events"."kind" = $1) and ("test_events"."id") < ($2)) order by "test_events"."id" desc limit $3',
      params: ['login', 7, 2],
    });
  });

  it('offers no way to change or remove a record', () => {
    const methods = Object.getOwnPropertyNames(
      Object.getPrototypeOf(Object.getPrototypeOf(events)),
    );
    expect(methods.sort()).toEqual([
      'append',
      'appendMany',
      'constructor',
      'count',
      'findCursorList',
      'findList',
      'findPage',
      'rowScope',
      'scopeValues',
      'scoped',
    ]);
  });

  describe('records that belong to a user (D107)', () => {
    const activities = new TestActivitiesRepository(recorder.txHost);
    const asOwner = <T>(fn: () => Promise<T>): Promise<T> => asUser('owner-1', fn);
    const columns = { sort: { createdAt: testActivities.createdAt } };
    const kind = eq(testActivities.kind, 'login');
    const owned = '("test_activities"."owner_id" = $1)';

    it('every read is limited to the owner, with and without a filter', async () => {
      await asOwner(async () => {
        await activities.findPage({ page: 1, perPage: 5 });
        await activities.findPage({ page: 1, perPage: 5, where: kind });
        await activities.count();
        await activities.count(kind);
        await activities.findList({ page: 1, perPage: 5 }, columns);
        await activities.findCursorList({ perPage: 5 }, columns);
      });

      const conditions = recorder.statements.map(({ sql: text, params }) => {
        expect(params.at(0)).toBe('owner-1');
        return /where (.+?)(?: order by .+)?$/.exec(text)?.[1];
      });
      const filtered = `(${owned} and "test_activities"."kind" = $2)`;
      expect(conditions).toEqual([owned, filtered, owned, filtered, owned, owned, owned]);
    });

    it('append and appendMany store the owner, never one the caller passes', async () => {
      const smuggled = { ownerId: 'somebody-else' } as object;
      const row = ['1', 'owner-1', 'login', '2026-10-05T03:00:00Z', '2026-10-05T03:00:00Z'];
      recorder.respondWith([row], [row, row]);

      await asOwner(() => activities.append({ kind: 'login', ...smuggled }));
      await asOwner(() =>
        activities.appendMany([{ kind: 'login', ...smuggled }, { kind: 'logout' }]),
      );

      expect(recorder.statements.map(({ params }) => params).filter((p) => p.length > 0)).toEqual([
        ['owner-1', 'login'],
        ['owner-1', 'login', 'owner-1', 'logout'],
      ]);
    });

    it('a raw "or" in the scope stays one condition: it cannot undo the filter', async () => {
      class SharedActivities extends TestActivitiesRepository {
        protected override rowScope(): SQL {
          return sql`${testActivities.ownerId} = 'owner-1' or ${testActivities.kind} = 'news'`;
        }
      }
      await new SharedActivities(recorder.txHost).count(kind);

      expect(recorder.statements.at(0)?.sql).toEndWith(
        `where (("test_activities"."owner_id" = 'owner-1' or "test_activities"."kind" = 'news') and "test_activities"."kind" = $1)`,
      );
    });

    it('without a signed-in user every method refuses and nothing is sent', async () => {
      for (const attempt of [
        () => activities.append({ kind: 'login' }),
        () => activities.appendMany([{ kind: 'login' }]),
        () => activities.findPage({ page: 1, perPage: 5 }),
        () => activities.count(),
        () => activities.findList({ page: 1, perPage: 5 }, columns),
        () => activities.findCursorList({ perPage: 5 }, columns),
      ] as (() => Promise<unknown>)[]) {
        await expect(attempt()).rejects.toBeInstanceOf(InternalServerError);
      }
      expect(recorder.statements).toEqual([]);
    });
  });
});
