import { beforeEach, describe, expect, it } from 'bun:test';
import { asc, eq, sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { runWithRequestContext } from '../core/context/request-context';
import { InternalServerError } from '../core/errors';
import { withoutManagedColumns } from './base.repository';
import { createSqlRecorder, rowOf } from '../../test/helpers/sql-recorder';
import {
  anOrder,
  ORDER_ID,
  TestAllDocumentsRepository,
  type TestDocument,
  testDocuments,
  TestDocumentsRepository,
  TestOrdersRepository,
  testOrders,
  type TestPrice,
  testPrices,
  TestPricesRepository,
} from '../../test/helpers/repository-fixtures';
import { asUser as asSignedIn } from '../../test/helpers/signed-in';

const COLUMNS =
  '"id", "code", "note", "secret", "created_at", "updated_at", "created_by", "updated_by", "deleted_at"';
const DELETED_AT = Temporal.Instant.from('2026-10-06T00:00:00Z');

const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithRequestContext(
    { requestId: 'req-base', locale: 'en', clientIp: '127.0.0.1', actor: 'user:42' },
    fn,
  );

describe('BaseRepository', () => {
  const recorder = createSqlRecorder();
  const orders = new TestOrdersRepository(recorder.txHost);
  const sqls = (): string[] => recorder.statements.map((statement) => statement.sql);
  const auditParams = (): unknown[] =>
    recorder.statements.find((statement) =>
      statement.sql.startsWith('insert into "record_changes"'),
    )?.params ?? [];

  beforeEach(() => {
    recorder.reset();
  });

  describe('reads only live rows', () => {
    it('findById', async () => {
      recorder.respondWith([rowOf(testOrders, anOrder())]);

      expect(await orders.findById(ORDER_ID)).toEqual(anOrder());
      expect(recorder.statements).toEqual([
        {
          sql: `select ${COLUMNS} from "test_orders" where ("test_orders"."deleted_at" is null and "test_orders"."id" = $1) limit $2`,
          params: [ORDER_ID, 1],
        },
      ]);
    });

    it('findById returns null when nothing matches', async () => {
      expect(await orders.findById(ORDER_ID)).toBeNull();
    });

    it('findPage orders by created_at DESC, id DESC and pages with limit/offset', async () => {
      await orders.findPage({ page: 3, perPage: 10 });

      expect(recorder.statements).toEqual([
        {
          sql: `select ${COLUMNS} from "test_orders" where "test_orders"."deleted_at" is null order by "test_orders"."created_at" desc, "test_orders"."id" desc limit $1 offset $2`,
          params: [10, 20],
        },
      ]);
    });

    it('findPage accepts another order', async () => {
      await orders.findPage({ page: 2, perPage: 5, orderBy: [asc(testOrders.code)] });

      expect(sqls()[0]).toContain('order by "test_orders"."code" asc limit $1 offset $2');
    });

    it('count', async () => {
      recorder.respondWith([[4]]);

      expect(await orders.count()).toBe(4);
      expect(sqls()).toEqual([
        'select count(*) from "test_orders" where "test_orders"."deleted_at" is null',
      ]);
    });

    it('count returns 0 when the query yields no row', async () => {
      expect(await orders.count()).toBe(0);
    });
  });

  describe('findList (D41)', () => {
    const columns = {
      sort: { code: testOrders.code, createdAt: testOrders.createdAt },
      search: [testOrders.code, testOrders.note],
    };

    it('sorts by the allowlist, ends with id, and pages and counts under the same conditions', async () => {
      recorder.respondWith([rowOf(testOrders, anOrder())], [[7]]);

      const result = await orders.findList(
        {
          page: 2,
          perPage: 5,
          sort: [{ field: 'code', direction: 'desc' }],
          q: '50%_off\\',
        },
        columns,
        eq(testOrders.secret, 'x'),
      );

      expect(result).toEqual({ rows: [anOrder()], total: 7 });
      const where = `where ("test_orders"."deleted_at" is null and (("test_orders"."code" ilike $1 or "test_orders"."note" ilike $2) and "test_orders"."secret" = $3))`;
      expect(recorder.statements).toEqual([
        {
          sql: `select ${COLUMNS} from "test_orders" ${where} order by "test_orders"."code" desc, "test_orders"."id" desc limit $4 offset $5`,
          params: ['%50\\%\\_off\\\\%', '%50\\%\\_off\\\\%', 'x', 5, 5],
        },
        {
          sql: `select count(*) from "test_orders" ${where}`,
          params: ['%50\\%\\_off\\\\%', '%50\\%\\_off\\\\%', 'x'],
        },
      ]);
    });

    it('without sort, q or filters it is the default page and the live count', async () => {
      recorder.respondWith([], [[0]]);

      expect(await orders.findList({ page: 1, perPage: 10 }, columns)).toEqual({
        rows: [],
        total: 0,
      });
      expect(sqls()).toEqual([
        // Page 1: drizzle (0.45) leaves out `offset 0`.
        `select ${COLUMNS} from "test_orders" where "test_orders"."deleted_at" is null order by "test_orders"."created_at" desc, "test_orders"."id" desc limit $1`,
        'select count(*) from "test_orders" where "test_orders"."deleted_at" is null',
      ]);
    });
  });

  describe('findCursorList (D120)', () => {
    const columns = { sort: { code: testOrders.code } };

    it('reads the live rows after the cursor, without an offset and without a count', async () => {
      const next = anOrder({ id: ORDER_ID.replace(/1$/, '2') });
      recorder.respondWith([rowOf(testOrders, anOrder()), rowOf(testOrders, next)]);
      const first = await orders.findCursorList({ perPage: 1 }, columns, eq(testOrders.note, 'x'));

      expect(first.rows).toEqual([anOrder()]);
      expect(
        await orders.findCursorList({ perPage: 1, cursor: first.nextCursor ?? '' }, columns),
      ).toEqual({ rows: [], nextCursor: null });
      const order = 'order by "test_orders"."created_at" desc, "test_orders"."id" desc';
      expect(recorder.statements).toEqual([
        {
          sql: `select ${COLUMNS} from "test_orders" where ("test_orders"."deleted_at" is null and ("test_orders"."note" = $1)) ${order} limit $2`,
          params: ['x', 2],
        },
        {
          sql: `select ${COLUMNS} from "test_orders" where ("test_orders"."deleted_at" is null and ("test_orders"."created_at", "test_orders"."id") < ($1, $2)) ${order} limit $3`,
          params: ['2026-10-05T03:00:00Z', ORDER_ID, 2],
        },
      ]);
    });
  });

  describe('create', () => {
    it('stamps created_by / updated_by with the actor and ignores managed columns from callers', async () => {
      recorder.respondWith([rowOf(testOrders, anOrder())]);

      await asUser(() =>
        orders.create({
          id: ORDER_ID,
          code: 'ORD-1',
          // Managed columns smuggled in by a caller (e.g. a DTO spread) are dropped:
          ...({ createdBy: 'user:attacker', deletedAt: DELETED_AT } as object),
        }),
      );

      const insert = recorder.statements.at(0);
      expect(insert?.sql).toStartWith('insert into "test_orders"');
      expect(insert?.params).toContain('user:42');
      expect(insert?.params).not.toContain('user:attacker');
      expect(insert?.sql).toContain('"deleted_at") values (');
      expect(insert?.params).toContain(ORDER_ID);
      // Inserts are not audited: the row itself is the record.
      expect(sqls().some((sql) => sql.includes('record_changes'))).toBe(false);
    });

    it('throws when INSERT … RETURNING yields no row', async () => {
      await expect(orders.create({ code: 'ORD-1' })).rejects.toBeInstanceOf(InternalServerError);
    });
  });

  describe('createMany (D122)', () => {
    it('inserts every row in one transaction, stamped like create, without an audit entry', async () => {
      const second = anOrder({ id: '0192f1d0-0000-7000-8000-000000000003', code: 'ORD-2' });
      recorder.respondWith([rowOf(testOrders, anOrder()), rowOf(testOrders, second)]);

      const created = await asUser(() =>
        orders.createMany([
          { id: ORDER_ID, code: 'ORD-1' },
          { code: 'ORD-2', ...({ createdBy: 'user:attacker', deletedAt: DELETED_AT } as object) },
        ]),
      );

      expect(created).toEqual([anOrder(), second]);
      expect(sqls()).toEqual([
        'BEGIN',
        expect.stringMatching(/^insert into "test_orders" .* values \(.*\), \(.*\) returning /),
        'COMMIT',
      ]);
      expect(recorder.statements.at(1)?.params).toEqual([
        ORDER_ID,
        'ORD-1',
        'user:42',
        'user:42',
        expect.any(String),
        'ORD-2',
        'user:42',
        'user:42',
      ]);
    });

    it('stores nothing for an empty list', async () => {
      expect(await orders.createMany([])).toEqual([]);
      expect(sqls().some((sql) => sql.startsWith('insert'))).toBe(false);
    });
  });

  describe('updateById', () => {
    it('locks, writes only the changed columns with the database clock, and audits them', async () => {
      recorder.respondWith(
        [rowOf(testOrders, anOrder())],
        [rowOf(testOrders, anOrder({ note: 'hello' }))],
      );

      const updated = await asUser(() => orders.updateById(ORDER_ID, { note: 'hello' }));

      expect(updated?.note).toBe('hello');
      expect(sqls().map((sql) => sql.split(' ')[0])).toEqual([
        'BEGIN',
        'select',
        'update',
        'insert',
        'COMMIT',
      ]);
      expect(sqls()[1]).toEndWith('for update');
      expect(recorder.statements.at(2)).toEqual({
        sql: `update "test_orders" set "note" = $1, "updated_at" = now(), "updated_by" = $2 where "test_orders"."id" = $3 returning ${COLUMNS}`,
        params: ['hello', 'user:42', ORDER_ID],
      });
      expect(auditParams().slice(0, 5)).toEqual([
        'test_orders',
        ORDER_ID,
        'UPDATE',
        JSON.stringify({ note: { from: null, to: 'hello' } }),
        'user:42',
      ]);
    });

    it('ignores managed columns in the patch', async () => {
      recorder.respondWith([rowOf(testOrders, anOrder())]);

      await orders.updateById(ORDER_ID, {
        ...({ createdBy: 'user:attacker', deletedAt: DELETED_AT, id: 'other' } as object),
      });

      expect(sqls()).toEqual(['BEGIN', expect.stringContaining('for update') as string, 'COMMIT']);
    });

    it('writes nothing when nothing changes', async () => {
      recorder.respondWith([rowOf(testOrders, anOrder())]);

      expect(await orders.updateById(ORDER_ID, { code: 'ORD-1' })).toEqual(anOrder());
      expect(sqls()).toHaveLength(3);
    });

    it('an exact decimal written another way is no change, and a real one is stored in full (D113)', async () => {
      const prices = new TestPricesRepository(recorder.txHost);
      const { createdAt, updatedAt, createdBy, updatedBy, deletedAt } = anOrder();
      const stamps = { createdAt, updatedAt, createdBy, updatedBy, deletedAt };
      const price: TestPrice = { id: ORDER_ID, amount: '12.50', ...stamps };
      recorder.respondWith([rowOf(testPrices, price)]);

      expect(await prices.updateById(ORDER_ID, { amount: '12.5' })).toEqual(price);
      expect(sqls()).toHaveLength(3);

      recorder.reset();
      recorder.respondWith([rowOf(testPrices, price)], [rowOf(testPrices, price)]);
      await prices.updateById(ORDER_ID, { amount: '13' });

      expect(recorder.statements.at(2)?.params[0]).toBe('13.00');
      expect(auditParams()[3]).toBe(JSON.stringify({ amount: { from: '12.50', to: '13.00' } }));
    });

    it('records a redacted column as changed without its values', async () => {
      recorder.respondWith([rowOf(testOrders, anOrder())], [rowOf(testOrders, anOrder())]);

      await orders.updateById(ORDER_ID, { secret: 'new-secret' });

      expect(auditParams()[3]).toBe(
        JSON.stringify({ secret: { from: '[REDACTED]', to: '[REDACTED]' } }),
      );
      expect(JSON.stringify(recorder.statements)).not.toContain('top-secret');
    });

    it('returns null for a missing or soft-deleted row without writing', async () => {
      expect(await orders.updateById(ORDER_ID, { note: 'x' })).toBeNull();

      recorder.reset();
      recorder.respondWith([rowOf(testOrders, anOrder({ deletedAt: DELETED_AT }))]);
      expect(await orders.updateById(ORDER_ID, { note: 'x' })).toBeNull();
      expect(sqls()).toHaveLength(3);
    });

    it('throws when the locked row cannot be updated', async () => {
      recorder.respondWith([rowOf(testOrders, anOrder())]);

      await expect(orders.updateById(ORDER_ID, { note: 'x' })).rejects.toBeInstanceOf(
        InternalServerError,
      );
    });
  });

  describe('softDeleteById / restoreById', () => {
    it('soft delete sets deleted_at = now() and audits SOFT_DELETE with the stored value', async () => {
      recorder.respondWith(
        [rowOf(testOrders, anOrder())],
        [rowOf(testOrders, anOrder({ deletedAt: DELETED_AT }))],
      );

      const deleted = await orders.softDeleteById(ORDER_ID);

      expect(deleted?.deletedAt).toEqual(DELETED_AT);
      expect(sqls()[2]).toStartWith(
        'update "test_orders" set "updated_at" = now(), "updated_by" = $1, "deleted_at" = now() where',
      );
      expect(auditParams().slice(2, 4)).toEqual([
        'SOFT_DELETE',
        JSON.stringify({ deleted_at: { from: null, to: '2026-10-06T00:00:00Z' } }),
      ]);
    });

    it('soft delete returns null for a missing or already deleted row', async () => {
      expect(await orders.softDeleteById(ORDER_ID)).toBeNull();

      recorder.reset();
      recorder.respondWith([rowOf(testOrders, anOrder({ deletedAt: DELETED_AT }))]);
      expect(await orders.softDeleteById(ORDER_ID)).toBeNull();
      expect(sqls()).toHaveLength(3);
    });

    it('restore locks only a deleted row, clears deleted_at and audits RESTORE', async () => {
      recorder.respondWith(
        [rowOf(testOrders, anOrder({ deletedAt: DELETED_AT }))],
        [rowOf(testOrders, anOrder())],
      );

      const restored = await orders.restoreById(ORDER_ID);

      expect(restored?.deletedAt).toBeNull();
      expect(sqls()[1]).toContain(
        'where ("test_orders"."id" = $1 and "test_orders"."deleted_at" is not null)',
      );
      expect(sqls()[2]).toContain('"deleted_at" = $2 where "test_orders"."id" = $3');
      expect(recorder.statements.at(2)?.params[1]).toBeNull();
      expect(auditParams().slice(2, 4)).toEqual([
        'RESTORE',
        JSON.stringify({ deleted_at: { from: '2026-10-06T00:00:00Z', to: null } }),
      ]);
    });

    it('restore returns null when the row is not deleted', async () => {
      expect(await orders.restoreById(ORDER_ID)).toBeNull();
      expect(sqls()).toHaveLength(3);
    });
  });
});

describe('BaseRepository limited to a scope (D107)', () => {
  const OWNER = '0192f1d0-0000-7000-8000-0000000000aa';
  const STRANGER = '0192f1d0-0000-7000-8000-0000000000bb';
  const DOCUMENT_ID = '0192f1d0-0000-7000-8000-0000000000d1';
  const LIVE_AND_OWNED =
    '"test_documents"."deleted_at" is null and ("test_documents"."owner_id" = $1)';

  const aDocument = (overrides: Partial<TestDocument> = {}): TestDocument => {
    const { createdAt, updatedAt, createdBy, updatedBy, deletedAt } = anOrder();
    return {
      id: DOCUMENT_ID,
      ownerId: OWNER,
      title: 'mine',
      createdAt,
      updatedAt,
      createdBy,
      updatedBy,
      deletedAt,
      ...overrides,
    };
  };

  const recorder = createSqlRecorder();
  const documents = new TestDocumentsRepository(recorder.txHost);
  const sqls = (): string[] => recorder.statements.map((statement) => statement.sql);

  beforeEach(() => {
    recorder.reset();
  });

  it('joins the page, the total and the detail', async () => {
    recorder.respondWith([], [[0]], []);
    await asSignedIn(OWNER, async () => {
      await documents.findList({ page: 1, perPage: 10 }, { sort: {}, search: [] });
      await documents.findCursorList({ perPage: 10 }, { sort: {} });
      await documents.findById(DOCUMENT_ID);
    });

    expect(sqls()).toEqual([
      expect.stringContaining(`where (${LIVE_AND_OWNED}) order by`) as string,
      `select count(*) from "test_documents" where (${LIVE_AND_OWNED})`,
      expect.stringContaining(`where (${LIVE_AND_OWNED}) order by`) as string,
      expect.stringContaining(
        `where (${LIVE_AND_OWNED} and "test_documents"."id" = $2) limit $3`,
      ) as string,
    ]);
    for (const { params } of recorder.statements) expect(params[0]).toBe(OWNER);
  });

  it('create fills the scope itself: an owner smuggled into the input is dropped', async () => {
    recorder.respondWith([rowOf(testDocuments, aDocument())]);

    await asSignedIn(OWNER, () =>
      documents.create({ title: 'mine', ...({ ownerId: STRANGER } as object) }),
    );

    const insert = recorder.statements.at(0);
    expect(insert?.sql).toStartWith('insert into "test_documents" ("id", "owner_id", "title"');
    expect(insert?.params[1]).toBe(OWNER);
    expect(insert?.params).not.toContain(STRANGER);
  });

  it('createMany fills the scope of every row, and refuses without a signed-in user', async () => {
    const smuggled = { title: 'mine', ...({ ownerId: STRANGER } as object) };
    await asSignedIn(OWNER, () => documents.createMany([smuggled, { title: 'too' }]));

    const params = recorder.statements.at(1)?.params ?? [];
    expect(params.filter((param) => param === OWNER)).toHaveLength(2);
    expect(params).not.toContain(STRANGER);

    recorder.reset();
    await expect(documents.createMany([{ title: 'nobody' }])).rejects.toBeInstanceOf(
      InternalServerError,
    );
    expect(sqls()).toEqual([]);
  });

  it('update, soft delete and restore lock inside the scope; a row outside it is null, unwritten', async () => {
    const owned = '("test_documents"."id" = $1 and ("test_documents"."owner_id" = $2))';
    for (const [write, where] of [
      [() => documents.updateById(DOCUMENT_ID, { title: 'x' }), owned],
      [() => documents.softDeleteById(DOCUMENT_ID), owned],
      [
        () => documents.restoreById(DOCUMENT_ID),
        '(("test_documents"."id" = $1 and "test_documents"."deleted_at" is not null) and ("test_documents"."owner_id" = $2))',
      ],
    ] as const) {
      recorder.reset();
      expect(await asSignedIn(STRANGER, write)).toBeNull();
      expect(sqls()).toEqual([
        'BEGIN',
        expect.stringContaining(`where ${where} order by`) as string,
        'COMMIT',
      ]);
      expect(sqls()[1]).toEndWith('for update');
      expect(recorder.statements.at(1)?.params).toEqual([DOCUMENT_ID, STRANGER]);
    }
  });

  it('update never hands a row to somebody else', async () => {
    recorder.respondWith(
      [rowOf(testDocuments, aDocument())],
      [rowOf(testDocuments, aDocument({ title: 'new' }))],
    );

    await asSignedIn(OWNER, () =>
      documents.updateById(DOCUMENT_ID, { title: 'new', ...({ ownerId: STRANGER } as object) }),
    );

    expect(sqls()[2]).toStartWith('update "test_documents" set "title" = $1, "updated_at" = now()');
    expect(JSON.stringify(recorder.statements)).not.toContain(STRANGER);
  });

  it('a raw "or" in the scope stays one condition: it cannot undo the id or the live-row check', async () => {
    class SharedDocuments extends TestAllDocumentsRepository {
      protected override rowScope(): SQL {
        return sql`${testDocuments.ownerId} = ${OWNER} or ${testDocuments.title} = 'shared'`;
      }
    }
    const shared = new SharedDocuments(recorder.txHost);

    await shared.findById(DOCUMENT_ID);
    await shared.updateById(DOCUMENT_ID, { title: 'x' });

    const scope = `("test_documents"."owner_id" = $N or "test_documents"."title" = 'shared')`;
    expect(sqls()[0]).toContain(
      `"deleted_at" is null and ${scope.replace('$N', '$1')} and "test_documents"."id" = $2)`,
    );
    expect(sqls()[2]).toContain(
      `where ("test_documents"."id" = $1 and ${scope.replace('$N', '$2')})`,
    );
  });

  it('without a signed-in user every method refuses and nothing reaches a row', async () => {
    for (const attempt of [
      () => documents.findById(DOCUMENT_ID),
      () => documents.findPage({ page: 1, perPage: 10 }),
      () => documents.findCursorList({ perPage: 10 }, { sort: {} }),
      () => documents.count(),
      () => documents.create({ title: 'x' }),
      () => documents.updateById(DOCUMENT_ID, { title: 'x' }),
      () => documents.softDeleteById(DOCUMENT_ID),
      () => documents.restoreById(DOCUMENT_ID),
    ]) {
      await expect(attempt()).rejects.toBeInstanceOf(InternalServerError);
    }
    expect(sqls().filter((sql) => sql !== 'BEGIN' && sql !== 'ROLLBACK')).toEqual([]);
  });

  it('a repository without the scope sees every row and must name the owner (D109)', async () => {
    const all = new TestAllDocumentsRepository(recorder.txHost);
    recorder.respondWith([[2]], [rowOf(testDocuments, aDocument())]);

    expect(await all.count()).toBe(2);
    await all.create({ title: 'for somebody', ownerId: OWNER });

    expect(sqls()[0]).toBe(
      'select count(*) from "test_documents" where "test_documents"."deleted_at" is null',
    );
    expect(recorder.statements.at(1)?.params).toContain(OWNER);
  });
});

describe('withoutManagedColumns', () => {
  it('drops managed columns and undefined members', () => {
    expect(
      withoutManagedColumns({
        id: 'x',
        createdBy: 'y',
        deletedAt: null,
        code: 'A',
        note: undefined,
      }),
    ).toEqual({ code: 'A' });
  });
});
