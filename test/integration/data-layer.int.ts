import { describe, expect, it } from 'bun:test';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { and, asc, eq, ilike, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { integer, varchar } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { databaseConfig } from '../../src/config/platform';
import { calendarDateField, instantField } from '../../src/core/dto/datetime.dto';
import { ConflictError, InternalServerError, NotFoundError } from '../../src/core/errors';
import { db, sqlClient } from '../../src/database/connection';
import { cursorPage } from '../../src/database/cursor-list';
import * as schema from '../../src/database/schema';
import { recordChanges, users } from '../../src/database/schema';
import {
  calendarDate,
  exactDecimal,
  instant,
  sequentialPrimaryKey,
} from '../../src/database/schema/columns';
import { appTable } from '../../src/database/schema/schemas';
import {
  afterCommit,
  defaultTxHost,
  TransactionHost,
  transactionStorage,
} from '../../src/database/transaction-host';
import { runInTransaction } from '../../src/database/transactional.decorator';
import { hasSqlState, isUniqueViolation } from '../../src/database/unique-violation';
import { parseCalendarDate, parseInstant } from '../../src/utils/datetime.util';
import { DecimalError, sumDecimals } from '../../src/utils/decimal.util';
import { UsersRepository } from '../../src/modules/users/users.repository';
import {
  asActor,
  INTEGRATION_ACTOR as ACTOR,
  INTEGRATION_REQUEST_ID,
  rejectionOf,
  unique,
} from '../helpers/integration';
import {
  TestActivitiesRepository,
  TestAllDocumentsRepository,
  TestDocumentPagesRepository,
  testDocuments,
  TestDocumentsRepository,
  testEvents,
  testInvoices,
  TestInvoicesRepository,
  testOrderNotes,
  testOrders,
  testOrderShipments,
  TestEventsRepository,
  TestOrderLinesRepository,
  TestOrderNotesRepository,
  TestOrdersRepository,
  TestOrderShipmentsRepository,
  testPrices,
  TestPricesRepository,
} from '../helpers/repository-fixtures';
import { asUser } from '../helpers/signed-in';

/**
 * The data layer on a real PostgreSQL: what the SQL recorder of the unit tests
 * cannot prove — row locks, rollbacks, partial unique indexes and the audit trail as stored.
 */

const orders = new TestOrdersRepository(defaultTxHost);
const lines = new TestOrderLinesRepository(defaultTxHost);
const events = new TestEventsRepository(defaultTxHost);
const notes = new TestOrderNotesRepository(defaultTxHost);
const shipments = new TestOrderShipmentsRepository(defaultTxHost);

/** Notes whose parent order must have been created by `owner` (ownership through parentScope). */
class ScopedNotes extends TestOrderNotesRepository {
  constructor(private readonly owner: string) {
    super(defaultTxHost);
  }

  protected override parentScope(): SQL | undefined {
    return eq(testOrders.createdBy, this.owner);
  }
}

/** Notes that refuse writes while the order's note says `submitted`. */
class SubmittedLockedNotes extends TestOrderNotesRepository {
  constructor() {
    super(defaultTxHost);
  }

  protected override assertParentWritable(parent: typeof testOrders.$inferSelect): void {
    if (parent.note === 'submitted') throw new ConflictError();
  }
}
const usersRepository = new UsersRepository();

const historyOf = (table: string, recordId: string) =>
  db
    .select()
    .from(recordChanges)
    .where(and(eq(recordChanges.tableName, table), eq(recordChanges.recordId, recordId)))
    .orderBy(asc(recordChanges.id));

describe('BaseRepository on PostgreSQL', () => {
  it('stores an update and its audit entry together, with the actor and redacted columns', async () => {
    const order = await asActor(() =>
      orders.create({ code: unique('A'), note: 'n1', secret: 's1' }),
    );
    const updated = await asActor(() => orders.updateById(order.id, { note: 'n2', secret: 's2' }));

    expect(updated).toMatchObject({ note: 'n2', secret: 's2', createdBy: ACTOR, updatedBy: ACTOR });
    const history = await historyOf('test_orders', order.id);
    expect(history).toHaveLength(1);
    expect(history.at(0)).toMatchObject({
      action: 'UPDATE',
      actor: ACTOR,
      requestId: INTEGRATION_REQUEST_ID,
      changes: {
        note: { from: 'n1', to: 'n2' },
        secret: { from: '[REDACTED]', to: '[REDACTED]' },
      },
    });
  });

  it('rolls back the update and its audit entry when the transaction fails later', async () => {
    const order = await asActor(() => orders.create({ code: unique('B'), note: 'kept' }));

    const failure = await rejectionOf(
      asActor(() =>
        runInTransaction(async () => {
          await orders.updateById(order.id, { note: 'rolled back' });
          throw new Error('fails after the update');
        }),
      ),
    );

    expect(failure).toEqual(new Error('fails after the update'));
    expect((await orders.findById(order.id))?.note).toBe('kept');
    expect(await historyOf('test_orders', order.id)).toEqual([]);
  });

  it('soft-deletes and restores, each with its audit entry', async () => {
    const order = await asActor(() => orders.create({ code: unique('C') }));

    expect(await asActor(() => orders.softDeleteById(order.id))).not.toBeNull();
    expect(await orders.findById(order.id)).toBeNull();
    const stored = await db.select().from(testOrders).where(eq(testOrders.id, order.id));
    expect(stored.at(0)?.deletedAt).not.toBeNull();

    expect(await asActor(() => orders.restoreById(order.id))).toMatchObject({ deletedAt: null });
    expect(await orders.findById(order.id)).not.toBeNull();
    expect((await historyOf('test_orders', order.id)).map((entry) => entry.action)).toEqual([
      'SOFT_DELETE',
      'RESTORE',
    ]);
  });

  it('serializes concurrent updates of one row (row lock): the audit trail is one unbroken chain', async () => {
    const order = await asActor(() => orders.create({ code: unique('D'), note: 'v0' }));

    await Promise.all(
      ['v1', 'v2', 'v3', 'v4'].map((note) => asActor(() => orders.updateById(order.id, { note }))),
    );

    const chain = (await historyOf('test_orders', order.id)).map(
      (entry) => (entry.changes as { note: { from: string; to: string } }).note,
    );
    expect(chain).toHaveLength(4);
    // Each update saw the previous one: no lost update, no audit entry from a stale read.
    expect(chain.map((change) => change.from)).toEqual([
      'v0',
      ...chain.slice(0, -1).map((change) => change.to),
    ]);
    expect((await orders.findById(order.id))?.note).toBe(chain.at(-1)?.to ?? 'no update');
  });
});

describe('ChildRepository on PostgreSQL', () => {
  it('syncs a header’s details in one transaction: update, insert, delete — audited under the header', async () => {
    const header = await asActor(() => orders.create({ code: unique('E') }));
    const keep = await asActor(() => lines.createForParent(header.id, { item: 'keep', qty: 1 }));
    const drop = await asActor(() => lines.createForParent(header.id, { item: 'drop', qty: 2 }));

    const synced = await asActor(() =>
      lines.syncForParent(header.id, [
        { id: keep.id, qty: 5 },
        { item: 'new', qty: 3 },
      ]),
    );

    expect(synced.map(({ item, qty }) => ({ item, qty }))).toEqual([
      { item: 'keep', qty: 5 },
      { item: 'new', qty: 3 },
    ]);
    const detailHistory = await db
      .select()
      .from(recordChanges)
      .where(
        and(eq(recordChanges.parentTable, 'test_orders'), eq(recordChanges.parentId, header.id)),
      )
      .orderBy(asc(recordChanges.id));
    expect(detailHistory.map(({ action, recordId }) => [action, recordId])).toEqual([
      ['DELETE', drop.id],
      ['UPDATE', keep.id],
    ]);
    expect((await orders.findById(header.id))?.updatedAt.epochMilliseconds).toBeGreaterThan(
      header.updatedAt.epochMilliseconds,
    );
  });

  it('rolls the whole sync back when one item is not a detail of the header', async () => {
    const header = await asActor(() => orders.create({ code: unique('F') }));
    const line = await asActor(() => lines.createForParent(header.id, { item: 'only', qty: 1 }));
    const other = await asActor(() => orders.create({ code: unique('G') }));
    const foreign = await asActor(() =>
      lines.createForParent(other.id, { item: 'foreign', qty: 1 }),
    );

    const failure = await rejectionOf(
      asActor(() =>
        lines.syncForParent(header.id, [
          { id: line.id, qty: 9 },
          { id: foreign.id, qty: 9 },
        ]),
      ),
    );

    expect(failure).toBeInstanceOf(NotFoundError);
    expect((await lines.findAllForParent(header.id)).map(({ qty }) => qty)).toEqual([1]);
  });

  it('hides the details of a soft-deleted header', async () => {
    const header = await asActor(() => orders.create({ code: unique('H') }));
    await asActor(() => lines.createForParent(header.id, { item: 'x', qty: 1 }));
    await asActor(() => orders.softDeleteById(header.id));

    expect(await rejectionOf(lines.findAllForParent(header.id))).toBeInstanceOf(NotFoundError);
  });
});

describe('DependentRepository on PostgreSQL (D33)', () => {
  it('hides children of a deleted parent without touching them; restore brings back only the live ones', async () => {
    const parent = await asActor(() => orders.create({ code: unique('I') }));
    const kept = await asActor(() => notes.createForParent(parent.id, { body: 'kept' }));
    const removed = await asActor(() => notes.createForParent(parent.id, { body: 'removed' }));
    await asActor(() => notes.softDeleteById(removed.id));

    await asActor(() => orders.softDeleteById(parent.id));
    expect(await notes.findById(kept.id)).toBeNull();
    expect(
      await rejectionOf(notes.findPageForParent(parent.id, { page: 1, perPage: 10 })),
    ).toBeInstanceOf(NotFoundError);
    expect(await asActor(() => notes.updateById(kept.id, { body: 'x' }))).toBeNull();
    expect(
      await rejectionOf(asActor(() => notes.createForParent(parent.id, { body: 'x' }))),
    ).toBeInstanceOf(NotFoundError);
    const stored = await db.select().from(testOrderNotes).where(eq(testOrderNotes.id, kept.id));
    expect(stored.at(0)?.deletedAt).toBeNull();

    await asActor(() => orders.restoreById(parent.id));
    const page = await notes.findPageForParent(parent.id, { page: 1, perPage: 10 });
    expect(page.map((note) => note.body)).toEqual(['kept']);
    expect(await notes.countForParent(parent.id)).toBe(1);
  });

  it('audits changes under the parent and never moves a row to another parent', async () => {
    const parent = await asActor(() => orders.create({ code: unique('J') }));
    const other = await asActor(() => orders.create({ code: unique('K') }));
    const note = await asActor(() => notes.createForParent(parent.id, { body: 'v1' }));

    const updated = await asActor(() =>
      notes.updateById(note.id, { body: 'v2', orderId: other.id }),
    );

    expect(updated).toMatchObject({ body: 'v2', orderId: parent.id });
    const history = await historyOf('test_order_notes', note.id);
    expect(
      history.map(({ action, parentTable, parentId }) => [action, parentTable, parentId]),
    ).toEqual([['UPDATE', 'test_orders', parent.id]]);
  });

  it('parentScope() hides another owner’s parent from every read and write (404, not 403)', async () => {
    const parent = await asActor(() => orders.create({ code: unique('L') }));
    const note = await asActor(() => notes.createForParent(parent.id, { body: 'mine' }));
    const strangers = new ScopedNotes('user:someone-else');
    const owners = new ScopedNotes(ACTOR);

    expect(await strangers.findById(note.id)).toBeNull();
    expect(
      await rejectionOf(strangers.findPageForParent(parent.id, { page: 1, perPage: 10 })),
    ).toBeInstanceOf(NotFoundError);
    expect(
      await rejectionOf(asActor(() => strangers.createForParent(parent.id, { body: 'x' }))),
    ).toBeInstanceOf(NotFoundError);
    expect(await asActor(() => strangers.updateById(note.id, { body: 'x' }))).toBeNull();
    expect(await asActor(() => strangers.softDeleteById(note.id))).toBeNull();
    expect((await owners.findById(note.id))?.body).toBe('mine');
  });

  it('assertParentWritable() refuses writes by the parent’s state and leaves nothing behind', async () => {
    const parent = await asActor(() => orders.create({ code: unique('M'), note: 'submitted' }));
    const guarded = new SubmittedLockedNotes();

    expect(
      await rejectionOf(asActor(() => guarded.createForParent(parent.id, { body: 'x' }))),
    ).toBeInstanceOf(ConflictError);
    expect(await notes.countForParent(parent.id)).toBe(0);
  });

  it('1:1: concurrent upserts of one parent leave one live row; the later ones update it', async () => {
    const parent = await asActor(() => orders.create({ code: unique('N') }));

    const results = await Promise.all(
      ['a', 'b', 'c', 'd'].map((carrier) =>
        asActor(() => shipments.upsertForParent(parent.id, { carrier })),
      ),
    );

    expect(results.filter((result) => result.created)).toHaveLength(1);
    const live = await db
      .select()
      .from(testOrderShipments)
      .where(and(eq(testOrderShipments.orderId, parent.id), isNull(testOrderShipments.deletedAt)));
    expect(live).toHaveLength(1);
    expect(['a', 'b', 'c', 'd']).toContain(live.at(0)?.carrier ?? 'none');
  });

  it('1:1: after a delete a new row is allowed; restoring the old one then is a unique violation', async () => {
    const parent = await asActor(() => orders.create({ code: unique('O') }));
    const first = await asActor(() => shipments.upsertForParent(parent.id, { carrier: 'old' }));
    await asActor(() => shipments.softDeleteForParent(parent.id));
    const second = await asActor(() => shipments.upsertForParent(parent.id, { carrier: 'new' }));

    expect(second.created).toBe(true);
    const conflict = await rejectionOf(asActor(() => shipments.restoreById(first.row.id)));
    expect(isUniqueViolation(conflict)).toBe(true);
    expect((await shipments.findOneForParent(parent.id))?.carrier).toBe('new');
  });

  it('concurrent child writes and a parent delete on one parent finish without a deadlock', async () => {
    const parent = await asActor(() => orders.create({ code: unique('P') }));
    const created = await Promise.all(
      [1, 2, 3, 4].map((n) => asActor(() => notes.createForParent(parent.id, { body: `n${n}` }))),
    );

    const outcomes = await Promise.allSettled([
      ...created.map((note) => asActor(() => notes.updateById(note.id, { body: `${note.body}!` }))),
      asActor(() => orders.softDeleteById(parent.id)),
      ...created.map((note) => asActor(() => notes.softDeleteById(note.id))),
    ]);

    expect(outcomes.every((outcome) => outcome.status === 'fulfilled')).toBe(true);
    expect(await orders.findById(parent.id)).toBeNull();
  });
});

describe('rows limited to their owner on PostgreSQL (D107)', () => {
  const documents = new TestDocumentsRepository(defaultTxHost);
  const allDocuments = new TestAllDocumentsRepository(defaultTxHost);
  const pages = new TestDocumentPagesRepository(defaultTxHost);
  const page = { page: 1, perPage: 10 };

  it('two owners: neither sees, counts, changes, deletes or restores the rows of the other', async () => {
    const [ada, bob] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    const mine = await asUser(ada, () => documents.create({ title: 'ada 1' }));
    const deleted = await asUser(ada, () => documents.create({ title: 'ada 2' }));
    await asUser(ada, () => documents.softDeleteById(deleted.id));
    const theirs = await asUser(bob, () => documents.create({ title: 'bob 1' }));

    const listed = await asUser(bob, () => documents.findList(page, { sort: {}, search: [] }));
    expect(listed.rows.map((row) => row.id)).toEqual([theirs.id]);
    expect(listed.total).toBe(1);
    expect(await asUser(bob, () => documents.findById(mine.id))).toBeNull();
    expect(await asUser(bob, () => documents.updateById(mine.id, { title: 'x' }))).toBeNull();
    expect(await asUser(bob, () => documents.softDeleteById(mine.id))).toBeNull();
    expect(await asUser(bob, () => documents.restoreById(deleted.id))).toBeNull();

    const stored = await db.select().from(testDocuments).where(eq(testDocuments.ownerId, ada));
    expect(stored.map((row) => [row.title, row.deletedAt === null]).sort()).toEqual([
      ['ada 1', true],
      ['ada 2', false],
    ]);
    expect(await historyOf('test_documents', mine.id)).toEqual([]);
    expect(await asUser(ada, () => documents.restoreById(deleted.id))).not.toBeNull();
  });

  it('an owner in the input is never stored, neither on create nor on update', async () => {
    const [ada, bob] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    const smuggled = { ownerId: bob } as object;
    const created = await asUser(ada, () => documents.create({ title: 'a', ...smuggled }));
    await asUser(ada, () => documents.updateById(created.id, { title: 'b', ...smuggled }));

    const [stored] = await db.select().from(testDocuments).where(eq(testDocuments.id, created.id));
    expect(stored).toMatchObject({ title: 'b', ownerId: ada });
  });

  it('records of two owners: each reads and counts its own, and stores no other owner', async () => {
    const activities = new TestActivitiesRepository(defaultTxHost);
    const [ada, bob] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    const smuggled = { ownerId: bob } as object;
    await asUser(ada, () => activities.append({ kind: 'a1', ...smuggled }));
    await asUser(bob, () => activities.append({ kind: 'b1' }));
    await asUser(ada, () => activities.appendMany([{ kind: 'a2', ...smuggled }, { kind: 'a3' }]));

    const columns = { sort: {} };
    const read = async () => {
      const list = await activities.findList(page, columns);
      const first = await activities.findCursorList({ perPage: 2 }, columns);
      const cursor = first.nextCursor;
      const rest =
        cursor === null
          ? []
          : (await activities.findCursorList({ perPage: 2, cursor }, columns)).rows;
      const kinds = (rows: { kind: string }[]) => rows.map(({ kind }) => kind);
      return [kinds(list.rows), list.total, kinds([...first.rows, ...rest])];
    };
    expect(await asUser(ada, read)).toEqual([['a3', 'a2', 'a1'], 3, ['a3', 'a2', 'a1']]);
    expect(await asUser(bob, read)).toEqual([['b1'], 1, ['b1']]);
    expect(await rejectionOf(activities.count())).toBeInstanceOf(InternalServerError);
  });

  it('details under a header of another owner are not found, for reads and writes', async () => {
    const [ada, bob] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    const header = await asUser(ada, () => documents.create({ title: 'a' }));
    const detail = await asUser(ada, () => pages.createForParent(header.id, { body: 'p1' }));

    for (const attempt of [
      () => pages.findAllForParent(header.id),
      () => pages.findByIdForParent(header.id, detail.id),
      () => pages.createForParent(header.id, { body: 'x' }),
      () => pages.updateForParent(header.id, detail.id, { body: 'x' }),
      () => pages.deleteForParent(header.id, detail.id),
      () => pages.syncForParent(header.id, []),
    ] as (() => Promise<unknown>)[]) {
      expect(await rejectionOf(asUser(bob, attempt))).toBeInstanceOf(NotFoundError);
    }
    const kept = await asUser(ada, () => pages.findAllForParent(header.id));
    expect(kept.map((row) => row.body)).toEqual(['p1']);
  });

  it('a row handed over while an update waits for its lock is no longer the first owner’s', async () => {
    const [ada, bob] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    const document = await asUser(ada, () => documents.create({ title: 'a' }));

    let waiting: Promise<unknown> = Promise.resolve();
    await runInTransaction(async () => {
      await allDocuments.updateById(document.id, { ownerId: bob });
      // Outside this transaction: a request of its own that now waits for the row lock.
      waiting = transactionStorage.exit(() =>
        asUser(ada, () => documents.updateById(document.id, { title: 'late' })),
      );
      await Bun.sleep(100);
    });

    expect(await waiting).toBeNull();
    expect(await asUser(bob, () => documents.findById(document.id))).toMatchObject({ title: 'a' });
  });

  it('without a signed-in user the scoped repository refuses; the one without a scope sees all (D109)', async () => {
    const document = await asUser(Bun.randomUUIDv7(), () => documents.create({ title: 'a' }));

    // asActor() has an actor text but no signed-in user, like a job.
    for (const attempt of [
      () => documents.findById(document.id),
      () => documents.count(),
      () => documents.create({ title: 'x' }),
      () => documents.softDeleteById(document.id),
    ] as (() => Promise<unknown>)[]) {
      expect(await rejectionOf(asActor(attempt))).toBeInstanceOf(InternalServerError);
    }
    expect((await allDocuments.findById(document.id))?.title).toBe('a');
  });
});

describe('activeUniqueIndex on PostgreSQL (users.email among live users)', () => {
  it('rejects a second live row with the same value, and allows it again after a soft delete', async () => {
    const email = `${unique('ada')}@example.com`;
    const input = { email, fullName: 'Ada', passwordHash: 'not-a-real-hash' };
    const first = await asActor(() => usersRepository.create(input));

    const duplicate = await rejectionOf(asActor(() => usersRepository.create(input)));
    expect(isUniqueViolation(duplicate)).toBe(true);

    await asActor(() => usersRepository.softDeleteById(first.id));
    const second = await asActor(() => usersRepository.create(input));
    expect(second.id).not.toBe(first.id);
    const live = await db.select().from(users).where(eq(users.email, email));
    expect(live.filter((row) => row.deletedAt === null)).toHaveLength(1);
  });
});

describe('list queries on PostgreSQL (D41)', () => {
  const columns = {
    sort: { code: testOrders.code, createdAt: testOrders.createdAt },
    search: [testOrders.note],
  };

  it('pages a sort with ties without repeating or skipping a row; total matches the filter', async () => {
    const tag = unique('tie');
    const created = [];
    for (let index = 0; index < 5; index += 1) {
      created.push(await asActor(() => orders.create({ code: tag, note: 'same' })));
    }
    const inTag = ilike(testOrders.code, tag);
    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const { rows, total } = await orders.findList(
        { page, perPage: 2, sort: [{ field: 'code', direction: 'asc' }] },
        columns,
        inTag,
      );
      expect(total).toBe(5);
      seen.push(...rows.map((row) => row.id));
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen)).toEqual(new Set(created.map((order) => order.id)));
    // Ties are broken by id in the direction of the last key.
    expect(seen).toEqual([...seen].sort());
  });

  it('matches %, _ and \\ in q literally', async () => {
    const tag = unique('esc');
    const literal = await asActor(() => orders.create({ code: tag, note: 'save 50%_off\\now' }));
    await asActor(() => orders.create({ code: tag, note: 'save 50xxoff now' }));
    await asActor(() => orders.create({ code: tag, note: 'save 50% only' }));

    const { rows, total } = await orders.findList(
      { page: 1, perPage: 10, q: '50%_off\\' },
      columns,
      ilike(testOrders.code, tag),
    );
    expect(rows.map((row) => row.id)).toEqual([literal.id]);
    expect(total).toBe(1);
  });

  it('users: q and the created range narrow the page and the total together', async () => {
    const tag = unique('list');
    const admin = await asActor(() =>
      usersRepository.create({
        email: `${tag}-admin@example.com`,
        fullName: `Admin ${tag}`,
        passwordHash: 'not-a-real-hash',
      }),
    );
    await asActor(() =>
      usersRepository.create({
        email: `${tag}-user@example.com`,
        fullName: `User ${tag}`,
        passwordHash: 'not-a-real-hash',
      }),
    );

    const base = { page: 1, perPage: 10, q: tag };
    expect((await usersRepository.findUserList(base)).total).toBe(2);
    const named = await usersRepository.findUserList({ ...base, q: `Admin ${tag}` });
    expect(named.rows.map((row) => row.id)).toEqual([admin.id]);
    expect(named.total).toBe(1);
    const later = await usersRepository.findUserList({
      ...base,
      createdFrom: admin.createdAt.add({ hours: 1 }),
    });
    expect(later.total).toBe(0);
    const sorted = await usersRepository.findUserList({
      ...base,
      sort: [{ field: 'email', direction: 'desc' }],
    });
    expect(sorted.rows.map((row) => row.email)).toEqual([
      `${tag}-user@example.com`,
      `${tag}-admin@example.com`,
    ]);
  });
});

describe('bulk inserts on PostgreSQL (D122, D123)', () => {
  const prices = new TestPricesRepository(defaultTxHost);
  const codesLike = (tag: string) =>
    db
      .select({ code: testOrders.code })
      .from(testOrders)
      .where(ilike(testOrders.code, `${tag}%`));

  it('stores more rows than one statement has parameters for, in the order given', async () => {
    const tag = unique('bulk');
    // Six parameters a row: 66,000, more than the driver or PostgreSQL takes at once.
    const inputs = Array.from({ length: 11_000 }, (_, index) => ({
      code: `${tag}-${String(index)}`,
      note: 'n',
      secret: 's',
    }));

    const created = await asActor(() => orders.createMany(inputs));

    expect(created.map((row) => row.code)).toEqual(inputs.map((input) => input.code));
    expect(await codesLike(tag)).toHaveLength(11_000);
    const [last] = await db
      .select()
      .from(testOrders)
      .where(eq(testOrders.code, inputs.at(-1)?.code ?? ''));
    expect(last).toMatchObject({ createdBy: ACTOR, updatedBy: ACTOR, deletedAt: null });
    expect(last.createdAt.toString()).toBe(created[0].createdAt.toString());
  });

  it('one refused row, also in the last statement: nothing is stored', async () => {
    const amount = '4242.42';
    const rows = [...Array.from({ length: 1500 }, () => ({ amount })), { amount: '-1' }];
    const failure = await rejectionOf(asActor(() => prices.createMany(rows)));

    expect(hasSqlState(failure, '23514')).toBe(true);
    expect(await db.select().from(testPrices).where(eq(testPrices.amount, amount))).toEqual([]);
  });

  it('inside a transaction whose caller goes on after the error, the list is still all or nothing', async () => {
    const [kept, dropped] = ['4343.43', '4444.44'];
    // Refused by the application, not by PostgreSQL, after the first statement was written.
    const rows = [
      ...Array.from({ length: 1500 }, () => ({ amount: dropped })),
      { amount: '1.005' },
    ];
    await asActor(() =>
      runInTransaction(async () => {
        await prices.create({ amount: kept });
        expect(await rejectionOf(prices.createMany(rows))).toBeInstanceOf(DecimalError);
        await prices.create({ amount: kept });
      }),
    );

    expect(await db.select().from(testPrices).where(eq(testPrices.amount, kept))).toHaveLength(2);
    expect(await db.select().from(testPrices).where(eq(testPrices.amount, dropped))).toEqual([]);
  });

  it('rows of one parent: a cursor list then reads each once, although all have the same time', async () => {
    const order = await asActor(() => orders.create({ code: unique('parent') }));
    const bodies = Array.from({ length: 7 }, (_, index) => ({ body: `note ${String(index)}` }));
    const created = await asActor(() => notes.createManyForParent(order.id, bodies));
    expect(created.map((row) => row.body)).toEqual(bodies.map((input) => input.body));

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await notes.findCursorListForParent(
        order.id,
        { perPage: 3, cursor },
        { sort: {} },
      );
      seen.push(...page.rows.map((row) => row.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen.toSorted()).toEqual(created.map((row) => row.id).toSorted());

    await asActor(() => orders.softDeleteById(order.id));
    expect(await rejectionOf(notes.createManyForParent(order.id, bodies))).toBeInstanceOf(
      NotFoundError,
    );
  });

  it('records get ascending ids in the order given', async () => {
    const kind = unique('many');
    const rows = await events.appendMany(Array.from({ length: 1200 }, () => ({ kind })));
    const ids = rows.map((row) => row.id);
    expect(ids).toEqual(ids.toSorted((a, b) => a - b));
    expect(await events.count(eq(testEvents.kind, kind))).toBe(1200);
  });

  it('rows that belong to a user are stored for the signed-in one', async () => {
    const owner = Bun.randomUUIDv7();
    const documents = new TestDocumentsRepository(defaultTxHost);
    const input = { title: 'mine', ...({ ownerId: Bun.randomUUIDv7() } as object) };
    await asUser(owner, () => documents.createMany([input, input]));
    expect(
      await db.select().from(testDocuments).where(eq(testDocuments.ownerId, owner)),
    ).toHaveLength(2);
  });
});

describe('a generated unique value on PostgreSQL (D124)', () => {
  const invoices = new TestInvoicesRepository(defaultTxHost);
  const from = (...numbers: string[]) => {
    const left = [...numbers];
    return () => left.shift() ?? 'none left';
  };
  const numbersOf = async (owner: string): Promise<string[]> =>
    (
      await db
        .select({ number: testInvoices.number })
        .from(testInvoices)
        .where(eq(testInvoices.ownerId, owner))
        .orderBy(asc(testInvoices.number))
    ).map((row) => row.number);

  it('a taken number is replaced by the next one inside a transaction, which goes on', async () => {
    const owner = Bun.randomUUIDv7();
    const log: string[] = [];
    await asUser(owner, async () => {
      await invoices.createNumbered(unique('ref'), from('INV-1'));
      await runInTransaction(async () => {
        await invoices.createNumbered(unique('ref'), from('INV-1', 'INV-1', 'INV-2'));
        await afterCommit(async () => {
          log.push(`numbers after the commit: ${(await numbersOf(owner)).join(' ')}`);
        });
        await invoices.createNumbered(unique('ref'), from('INV-2', 'INV-3'));
        expect(log).toEqual([]);
      });
    });
    expect(log).toEqual(['numbers after the commit: INV-1 INV-2 INV-3']);
  });

  it('two owners may have the same number', async () => {
    const [ada, bob] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    for (const owner of [ada, bob]) {
      await asUser(owner, () => invoices.createNumbered(unique('ref'), from('INV-7', 'INV-8')));
    }
    expect([await numbersOf(ada), await numbersOf(bob)]).toEqual([['INV-7'], ['INV-7']]);
  });

  it('a value the client chose that is taken is its conflict at once, without another try', async () => {
    const owner = Bun.randomUUIDv7();
    const reference = unique('ref');
    let made = 0;
    const next = () => `INV-${String((made += 1))}`;
    await asUser(owner, async () => {
      await invoices.createNumbered(reference, next);
      const failure = await rejectionOf(invoices.createNumbered(reference, next));
      expect(isUniqueViolation(failure, 'test_invoices_reference_unique')).toBe(true);
    });
    expect(made).toBe(2);
  });

  it('two transactions that pick the same number at once both end with one of their own', async () => {
    const owner = Bun.randomUUIDv7();
    const create = () =>
      asUser(owner, () =>
        runInTransaction(async () => {
          await invoices.createNumbered(unique('ref'), from('INV-1', 'INV-2'));
          await Bun.sleep(30);
        }),
      );
    await Promise.all([create(), create()]);
    expect(await numbersOf(owner)).toEqual(['INV-1', 'INV-2']);
  });
});

describe('work side by side in one transaction on PostgreSQL (D122)', () => {
  const prices = new TestPricesRepository(defaultTxHost);
  const invoices = new TestInvoicesRepository(defaultTxHost);
  const refused = new Error('the work next to it failed');

  /** The transaction is over only after this: a write that arrives after its end would be stored. */
  const ended = (works: Promise<unknown>[]) =>
    Promise.race([Promise.allSettled(works), Bun.sleep(1000)]);
  const failureOf = async (start: () => Promise<unknown>[]): Promise<unknown> => {
    let works: Promise<unknown>[] = [];
    const failure = await rejectionOf(
      runInTransaction(() => {
        works = start();
        return Promise.all(works);
      }),
    );
    await ended(works);
    return failure;
  };
  const storedPrices = (amount: string) => db.$count(testPrices, eq(testPrices.amount, amount));

  it('two bulk inserts: refused, and neither is stored', async () => {
    const amount = '5151.51';
    const list = Array.from({ length: 1500 }, () => ({ amount }));
    const failure = await failureOf(() => [prices.createMany(list), prices.createMany(list)]);

    expect(failure).toBeInstanceOf(InternalServerError);
    expect(await storedPrices(amount)).toBe(0);
  });

  it('two generated values: refused, and neither is stored', async () => {
    const owner = Bun.randomUUIDv7();
    const failure = await asUser(owner, () =>
      failureOf(() => [
        invoices.createNumbered(unique('ref'), () => 'INV-1'),
        invoices.createNumbered(unique('ref'), () => 'INV-2'),
      ]),
    );

    expect(failure).toBeInstanceOf(InternalServerError);
    expect(await db.$count(testInvoices, eq(testInvoices.ownerId, owner))).toBe(0);
  });

  it('a bulk insert next to work that fails at once is undone with the transaction', async () => {
    const amount = '5252.52';
    const list = Array.from({ length: 1500 }, () => ({ amount }));
    const failure = await failureOf(() => [prices.createMany(list), Promise.reject(refused)]);

    expect(failure).toBe(refused);
    expect(await storedPrices(amount)).toBe(0);
  });

  it('a generated value next to work that fails at once is not tried again after the rollback', async () => {
    const owner = Bun.randomUUIDv7();
    const numbers = ['INV-1', 'INV-2'];
    const failure = await asUser(owner, async () => {
      await invoices.createNumbered(unique('ref'), () => 'INV-1');
      return failureOf(() => [
        invoices.createNumbered(unique('ref'), () => numbers.shift() ?? 'none left'),
        Promise.reject(refused),
      ]);
    });

    expect(failure).toBe(refused);
    expect(await db.$count(testInvoices, eq(testInvoices.ownerId, owner))).toBe(1);
  });

  it('a caller that goes on after that failure commits the whole list or nothing of it', async () => {
    const [whole, broken] = ['5353.53', '5454.54'];
    for (const [amount, last] of [
      [whole, whole],
      [broken, '-1'],
    ]) {
      const list = [...Array.from({ length: 1500 }, () => ({ amount })), { amount: last }];
      let works: Promise<unknown>[] = [];
      await runInTransaction(async () => {
        works = [prices.createMany(list), Promise.reject(refused)];
        expect(await rejectionOf(Promise.all(works))).toBe(refused);
      });
      await ended(works);
    }

    expect(await storedPrices(whole)).toBe(1501);
    expect(await storedPrices(broken)).toBe(0);
  });
});

describe('single writes side by side in one transaction on PostgreSQL (D125)', () => {
  const refused = new Error('the work next to it failed');
  const newOrder = () => asActor(() => orders.create({ code: unique('side'), note: 'old' }));
  const failsAfterAStatement = async (): Promise<never> => {
    await orders.count();
    throw refused;
  };
  const stateOf = async (id: string) => ({
    note: (await db.select().from(testOrders).where(eq(testOrders.id, id))).at(0)?.note,
    changes: (await historyOf('test_orders', id)).length,
  });
  const storedOf = (amount: string) => db.$count(testPrices, eq(testPrices.amount, amount));
  const reported = (work: Promise<unknown>) =>
    Promise.race([
      work.then(
        () => 'done',
        () => 'failed',
      ),
      Bun.sleep(1000).then(() => 'never ended'),
    ]);

  it('an update next to work that fails is undone with the transaction, and ends', async () => {
    const { id } = await newOrder();
    let work: Promise<unknown> = Promise.resolve();
    const failure = await rejectionOf(
      asActor(() =>
        runInTransaction(() => {
          work = orders.updateById(id, { note: 'new' });
          return Promise.all([work, Promise.reject(refused)]);
        }),
      ),
    );

    expect(failure).toBe(refused);
    expect(await reported(work)).not.toBe('never ended');
    expect(await stateOf(id)).toEqual({ note: 'old', changes: 0 });
  });

  it('a caller that goes on after that failure commits the update with its audit entry', async () => {
    const { id } = await newOrder();
    await asActor(() =>
      runInTransaction(async () => {
        await rejectionOf(
          Promise.all([orders.updateById(id, { note: 'new' }), failsAfterAStatement()]),
        );
      }),
    );
    await Bun.sleep(50);

    expect(await stateOf(id)).toEqual({ note: 'new', changes: 1 });
  });

  it('a caller that goes on commits every write of a method that joined the transaction', async () => {
    const [first, second] = [await newOrder(), await newOrder()];
    const both = () =>
      runInTransaction(async () => {
        await orders.updateById(first.id, { note: 'new' });
        await Bun.sleep(5);
        await orders.updateById(second.id, { note: 'new' });
      });
    await asActor(() =>
      runInTransaction(async () => {
        await rejectionOf(Promise.all([both(), Promise.reject(refused)]));
      }),
    );
    await Bun.sleep(50);

    expect(await stateOf(first.id)).toEqual({ note: 'new', changes: 1 });
    expect(await stateOf(second.id)).toEqual({ note: 'new', changes: 1 });
  });

  it('an update next to work that fails is undone with the savepoint around both', async () => {
    const { id } = await newOrder();
    await asActor(() =>
      runInTransaction(async () => {
        const failure = await rejectionOf(
          defaultTxHost.runNested(() =>
            Promise.all([orders.updateById(id, { note: 'new' }), Promise.reject(refused)]),
          ),
        );
        expect(failure).toBe(refused);
      }),
    );

    expect(await stateOf(id)).toEqual({ note: 'old', changes: 0 });
  });

  it('a late write that fails does not end the transaction of another request', async () => {
    const late = async () => {
      await orders.count();
      await Bun.sleep(6);
      await orders.create({ code: null as unknown as string });
    };
    const failing = Array.from({ length: 6 }, () =>
      rejectionOf(runInTransaction(() => Promise.all([late(), Promise.reject(refused)]))),
    );
    // More than the pool has connections: one that is given back is taken at once.
    const others = Array.from({ length: 60 }, () =>
      rejectionOf(
        runInTransaction(async () => {
          await orders.create({ code: unique('other') });
          await Bun.sleep(6);
          await orders.create({ code: unique('other') });
        }),
      ),
    );

    expect((await Promise.all(others)).filter((error) => error !== undefined)).toEqual([]);
    expect(await Promise.all(failing)).toEqual(failing.map(() => refused));
  });

  it('a single insert that is refused while the caller goes on is reported: no commit without rows', async () => {
    const prices = new TestPricesRepository(defaultTxHost);
    const amount = '5656.56';
    const { id: orderId } = await newOrder();
    const refusedInserts: [state: string, insert: () => Promise<unknown>][] = [
      ['23514', () => prices.create({ amount: '-1' })],
      ['22001', () => events.append({ kind: 'x'.repeat(51) })],
      ['22001', () => notes.createForParent(orderId, { body: 'x'.repeat(201) })],
    ];

    for (const [state, insert] of refusedInserts) {
      let followed = false;
      const failure = await rejectionOf(
        runInTransaction(async () => {
          await prices.create({ amount });
          await afterCommit(() => Promise.resolve(void (followed = true)));
          await rejectionOf(Promise.all([insert(), Promise.reject(refused)]));
        }),
      );
      expect(hasSqlState(failure, state)).toBe(true);
      expect({ followed, stored: await storedOf(amount) }).toEqual({ followed: false, stored: 0 });
    }
  });

  it('a single insert that is refused in a savepoint undoes only that savepoint', async () => {
    const prices = new TestPricesRepository(defaultTxHost);
    const [kept, undone] = ['5757.57', '5858.58'];
    await runInTransaction(async () => {
      await prices.create({ amount: kept });
      const failure = await rejectionOf(
        defaultTxHost.runNested(async () => {
          await prices.create({ amount: undone });
          await rejectionOf(
            Promise.all([prices.create({ amount: '-1' }), Promise.reject(refused)]),
          );
        }),
      );
      expect(hasSqlState(failure, '23514')).toBe(true);
    });

    expect([await storedOf(kept), await storedOf(undone)]).toEqual([1, 0]);
  });

  it('a single insert next to a bulk insert is refused, and nothing reported as done is lost', async () => {
    const prices = new TestPricesRepository(defaultTxHost);
    const list = () => prices.createMany([{ amount: '1' }, { amount: '-1' }]);
    const beside = async (createFirst: boolean) => {
      const code = unique('beside');
      const create = () => orders.create({ code });
      const outcomes = await runInTransaction(() =>
        Promise.all(
          (createFirst ? [create, list] : [list, create]).map((work) => reported(work())),
        ),
      );
      return { outcomes, stored: await db.$count(testOrders, eq(testOrders.code, code)) };
    };

    expect(await beside(true)).toEqual({ outcomes: ['done', 'failed'], stored: 1 });
    expect(await beside(false)).toEqual({ outcomes: ['failed', 'failed'], stored: 0 });
  });

  it('a query that joins without a method around it is stored once', async () => {
    const kind = unique('once');
    await runInTransaction(async () => {
      await rejectionOf(
        Promise.all([
          defaultTxHost.run(() => defaultTxHost.tx.insert(testEvents).values({ kind })),
          Promise.reject(refused),
        ]),
      );
    });

    expect(await db.$count(testEvents, eq(testEvents.kind, kind))).toBe(1);
  });

  it('a step that writes only after the rollback is refused', async () => {
    const { id } = await newOrder();
    const code = unique('late');
    const step = async () => {
      await orders.findById(id);
      await Bun.sleep(5);
      await orders.create({ code });
    };
    const update = async () => {
      await orders.findById(id);
      await Bun.sleep(5);
      await orders.updateById(id, { note: 'new' });
    };
    let works: Promise<unknown>[] = [];
    await rejectionOf(
      asActor(() =>
        runInTransaction(() => {
          works = [step(), update()];
          return Promise.all([...works, Promise.reject(refused)]);
        }),
      ),
    );

    expect(await Promise.all(works.map(reported))).toEqual(['failed', 'failed']);
    expect(await stateOf(id)).toEqual({ note: 'old', changes: 0 });
    expect(await db.$count(testOrders, eq(testOrders.code, code))).toBe(0);
  });
});

describe('a connection that is lost inside a transaction on PostgreSQL', () => {
  type Scenario = (step: {
    host: TransactionHost;
    othersWrote: Promise<unknown>;
    late: string;
  }) => Promise<unknown>;
  const write = (host: TransactionHost, kind: string) =>
    host.tx.insert(testEvents).values({ kind }).returning();
  const scenarios: Record<string, Scenario> = {
    'ends without another statement': ({ othersWrote }) => othersWrote,
    'goes on writing': async ({ host, othersWrote, late }) => {
      await othersWrote;
      await write(host, late);
    },
    'fails on its own': async ({ othersWrote }) => {
      await othersWrote;
      throw new Error('refused');
    },
    'has a query running': ({ host }) => host.tx.execute(sql`select pg_sleep(5)`),
    'has failed and waits for the work next to it': ({ host, othersWrote, late }) =>
      Promise.all([
        host.run(async () => {
          await othersWrote;
          await write(host, late);
        }),
        Promise.reject(new Error('refused')),
      ]),
    'has a savepoint open and goes on after it': async ({ host, othersWrote, late }) => {
      await host
        .runNested(async () => {
          await othersWrote;
          await write(host, late);
        })
        .catch(() => undefined);
      await write(host, late);
    },
    'has a savepoint open that fails': ({ host, othersWrote }) =>
      host.runNested(async () => {
        await othersWrote;
        throw new Error('refused');
      }),
  };

  /** Loses the connection of a transaction, and gives the pool's only connection to another one. */
  const loseConnection = async (scenario: Scenario, otherFails: boolean) => {
    const client = postgres(databaseConfig.DATABASE_URL, { max: 1 });
    const host = new TransactionHost(drizzle(client, { schema }));
    const [started, othersWrote, over] = [
      Promise.withResolvers<number>(),
      Promise.withResolvers<unknown>(),
      Promise.withResolvers<unknown>(),
    ];
    const [mine, late, other] = [unique('lost'), unique('late'), unique('other')];
    let followed = false;
    const reported = (work: Promise<unknown>) =>
      Promise.race([
        work.then(
          () => 'done',
          () => 'failed',
        ),
        Bun.sleep(2000).then(() => 'never ended'),
      ]);
    try {
      const lost = reported(
        host.run(async () => {
          const [row] = await host.tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
          await write(host, mine);
          await afterCommit(() => Promise.resolve(void (followed = true)));
          started.resolve(Number(row?.pid));
          try {
            await scenario({ host, othersWrote: othersWrote.promise, late });
          } finally {
            over.resolve(undefined);
          }
        }),
      );
      await sqlClient`select pg_terminate_backend(${await started.promise})`;
      const first = await lost;
      const second = await reported(
        host.run(async () => {
          await write(host, other);
          othersWrote.resolve(undefined);
          await Promise.race([over.promise, Bun.sleep(500)]);
          await Bun.sleep(20); // what the first transaction still sends arrives now
          await write(host, other);
          if (otherFails) throw new Error('refused');
        }),
      );
      const third = await reported(host.run(() => host.tx.execute(sql`select 1`)));
      const stored = (kind: string) => db.$count(testEvents, eq(testEvents.kind, kind));
      return {
        reported: [first, second, third],
        followed,
        stored: [await stored(mine), await stored(late), await stored(other)],
      };
    } finally {
      await client.end({ timeout: 0 });
    }
  };

  for (const [name, scenario] of Object.entries(scenarios)) {
    it(`${name}: it is undone, and the next one on that connection is whole`, async () => {
      expect(await loseConnection(scenario, false)).toEqual({
        reported: ['failed', 'done', 'done'],
        followed: false,
        stored: [0, 0, 2],
      });
      expect(await loseConnection(scenario, true)).toEqual({
        reported: ['failed', 'failed', 'done'],
        followed: false,
        stored: [0, 0, 0],
      });
    });
  }
});

describe('a database that is away for a moment (D126)', () => {
  /** PostgreSQL behind a port that can be closed, which also cuts its open connections. */
  const reachableThrough = () => {
    const { hostname, port } = new URL(databaseConfig.DATABASE_URL);
    const host = hostname.replace(/^\[|\]$/g, ''); // an IPv6 address stands in brackets in a URL
    const sockets = new Set<Socket>();
    let server: Server | undefined;
    const listen = async (at = 0): Promise<number> => {
      server = createServer((client) => {
        const upstream = connect(Number(port === '' ? 5432 : port), host);
        for (const socket of [client, upstream]) {
          sockets.add(socket);
          socket.on('error', () => undefined);
          socket.on('close', () => {
            client.destroy();
            upstream.destroy();
          });
        }
        client.pipe(upstream).pipe(client);
      }).listen(at, '127.0.0.1');
      await once(server, 'listening');
      return (server.address() as AddressInfo).port;
    };
    const cut = async (): Promise<void> => {
      server?.close();
      for (const socket of sockets) socket.destroy();
      await Bun.sleep(50); // the client sees its connections close
    };
    return { listen, cut };
  };

  it('the pool of the application answers again within seconds, not after 10 to 20', async () => {
    const database = reachableThrough();
    const port = await database.listen();
    const url = new URL(databaseConfig.DATABASE_URL);
    url.host = `127.0.0.1:${String(port)}`;
    const max = 20;
    const client = postgres(url.toString(), { max, backoff: sqlClient.options.backoff });
    const burst = (text: string) =>
      Promise.allSettled(Array.from({ length: max }, () => client.unsafe(text)));
    const succeeded = (results: PromiseSettledResult<unknown>[]) =>
      results.filter(({ status }) => status === 'fulfilled').length;
    try {
      expect(succeeded(await burst('select pg_sleep(0.1)'))).toBe(max); // a connection for each
      await database.cut();
      expect(succeeded(await burst('select 1'))).toBe(0);

      await database.listen(port);
      const back = performance.now();
      let answered = false;
      while (!answered && performance.now() - back < 4000) {
        answered = succeeded(await burst('select 1')) === max;
        await Bun.sleep(20);
      }
      expect(answered).toBe(true);
    } finally {
      await client.end({ timeout: 0 });
      await database.cut();
    }
  });
});

describe('time fields of a request on PostgreSQL (D13)', () => {
  it('the first and the last value a client may send are stored and read back', async () => {
    for (const at of ['0001-01-01T00:00:00Z', '9999-12-31T23:59:59.999999Z']) {
      const sent = instantField.parse(at).toString();
      const [row] = await sqlClient<{ at: string }[]>`select ${sent}::text::timestamptz as at`;
      expect(parseInstant(row.at).toString()).toBe(at);
    }
    for (const day of ['0001-01-01', '9999-12-31']) {
      const sent = calendarDateField.parse(day).toString();
      const [row] = await sqlClient<{ day: string }[]>`select ${sent}::text::date as day`;
      expect(parseCalendarDate(row.day).toString()).toBe(day);
    }
  });
});

describe('cursor lists on PostgreSQL (D120)', () => {
  it('walks rows that tie, in both directions, without repeating or skipping one', async () => {
    const tag = unique('cursor');
    const created = [];
    for (let index = 0; index < 5; index += 1) {
      created.push(await asActor(() => orders.create({ code: tag })));
    }
    for (const direction of ['asc', 'desc'] as const) {
      const seen: string[] = [];
      let cursor: string | null | undefined;
      while (cursor !== null) {
        const page: Awaited<ReturnType<typeof orders.findCursorList>> = await orders.findCursorList(
          { perPage: 2, cursor, sort: [{ field: 'code', direction }] },
          { sort: { code: testOrders.code } },
          eq(testOrders.code, tag),
        );
        seen.push(...page.rows.map((row) => row.id));
        cursor = page.nextCursor;
      }
      const ids = created.map((order) => order.id).sort();
      expect(seen).toEqual(direction === 'asc' ? ids : ids.reverse());
    }
  });

  it('records go on after the id of the cursor', async () => {
    const kind = unique('scroll');
    const ids: number[] = [];
    for (let index = 0; index < 3; index += 1) ids.push((await events.append({ kind })).id);

    const only = eq(testEvents.kind, kind);
    const first = await events.findCursorList({ perPage: 2 }, { sort: {} }, only);
    const cursor = first.nextCursor ?? '';
    const second = await events.findCursorList({ perPage: 2, cursor }, { sort: {} }, only);
    expect([first, second].map((page) => page.rows.map((row) => row.id))).toEqual([
      [ids[2], ids[1]],
      [ids[0]],
    ]);
    expect(second.nextCursor).toBeNull();
  });

  // The check of a cursor promises a 400 instead of a 500: what it lets through, PostgreSQL must
  // take. So: the furthest value of every type that passes the check.
  it('PostgreSQL takes every value the check of a cursor lets through', async () => {
    const extremes = appTable('test_cursor_extremes', {
      id: sequentialPrimaryKey(),
      seenAt: instant('seen_at').notNull(),
      dueDate: calendarDate('due_date').notNull(),
      rank: integer('rank').notNull(),
      price: exactDecimal('price', { precision: 20, scale: 2 }).notNull(),
      code: varchar('code', { length: 255 }).notNull(),
    });
    await sqlClient.unsafe(
      'create table test_cursor_extremes (id bigint generated always as identity primary key, seen_at timestamptz not null, due_date date not null, rank integer not null, price numeric(20, 2) not null, code varchar(255) not null)',
    );
    const values: [keyof typeof extremes.$inferSelect, string, unknown][] = [
      ['seenAt', 'seen_at', '0001-01-01T00:00:00Z'],
      ['seenAt', 'seen_at', '9999-12-31T23:59:59.999999Z'],
      ['seenAt', 'seen_at', '2026-12-31T23:59:60Z'],
      ['dueDate', 'due_date', '0001-01-01'],
      ['dueDate', 'due_date', '9999-12-31'],
      ['rank', 'rank', 2 ** 31 - 1],
      ['rank', 'rank', -(2 ** 31)],
      ['price', 'price', '999999999999999999.99'],
      ['price', 'price', '-999999999999999999.99'],
      ['code', 'code', ''],
      ['code', 'code', "'; \\ \uD800 \u0001 🙂"],
      ['code', 'code', 'x'.repeat(1000)],
    ];
    for (const [field, column, value] of values) {
      for (const id of [Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]) {
        const cursor = Buffer.from(JSON.stringify([`${column},id`, value, id])).toString(
          'base64url',
        );
        const failure = await rejectionOf(
          cursorPage({
            query: { perPage: 1, cursor, sort: [{ field, direction: 'asc' }] },
            columns: { sort: { [field]: extremes[field] } },
            table: extremes,
            page: async ({ orderBy, where, perPage }) =>
              db
                .select()
                .from(extremes)
                .where(where)
                .orderBy(...orderBy)
                .limit(perPage),
          }),
        );
        expect([field, value, failure]).toEqual([field, value, undefined]);
      }
    }
  });
});

describe('AppendOnlyRepository on PostgreSQL', () => {
  it('appends with a sequential id and pages newest first', async () => {
    const kind = unique('event');
    const appended = [];
    for (const step of ['one', 'two', 'three']) {
      appended.push(await events.append({ kind: `${kind}-${step}` }));
    }

    expect(appended.map((event) => event.id)).toEqual(
      [...appended.map((event) => event.id)].sort((a, b) => a - b),
    );
    const page = await events.findPage({ page: 1, perPage: 3 });
    expect(page.map((event) => event.kind)).toEqual([
      `${kind}-three`,
      `${kind}-two`,
      `${kind}-one`,
    ]);
  });
});

describe('exact decimals on PostgreSQL (D113)', () => {
  const prices = new TestPricesRepository(defaultTxHost);
  const BEYOND_NUMBERS = '900719925474099301.01';

  it('come back digit by digit, also those a JavaScript number cannot hold', async () => {
    const stored = await asActor(() => prices.create({ amount: BEYOND_NUMBERS }));

    expect(Number(BEYOND_NUMBERS).toString()).not.toBe(BEYOND_NUMBERS);
    expect((await prices.findById(stored.id))?.amount).toBe(BEYOND_NUMBERS);
  });

  it('a total in SQL and one in the application agree', async () => {
    const amounts = ['0.1', '0.2', BEYOND_NUMBERS];
    const ids: string[] = [];
    for (const amount of amounts) {
      ids.push((await asActor(() => prices.create({ amount }))).id);
    }
    const [total] = await db
      .select({ amount: sql<string>`coalesce(sum(${testPrices.amount}), 0)` })
      .from(testPrices)
      .where(inArray(testPrices.id, ids));

    expect(total.amount).toBe('900719925474099301.31');
    expect(sumDecimals(amounts)).toBe('900719925474099301.31');
  });

  it('a total of no rows is NULL unless the query says 0, as sumDecimals() does', async () => {
    const [none] = await db
      .select({
        bare: sql<string | null>`sum(${testPrices.amount})`,
        total: sql<string>`coalesce(sum(${testPrices.amount}), 0)`,
      })
      .from(testPrices)
      .where(sql`false`);

    expect(none).toEqual({ bare: null, total: sumDecimals([]) });
  });

  it('the same value written another way leaves no trace in record_changes', async () => {
    const { id } = await asActor(() => prices.create({ amount: '12.50' }));

    await asActor(() => prices.updateById(id, { amount: '12.5' }));
    expect(await historyOf('test_prices', id)).toEqual([]);

    await asActor(() => prices.updateById(id, { amount: '12.51' }));
    expect((await historyOf('test_prices', id)).map(({ changes }) => changes)).toEqual([
      { amount: { from: '12.50', to: '12.51' } },
    ]);
  });

  it('an extra decimal is refused, not rounded, and a CHECK holds for every writer', async () => {
    const tooFine = await rejectionOf(asActor(() => prices.create({ amount: '0.005' })));
    expect(tooFine).toBeInstanceOf(DecimalError);

    const negative = (await rejectionOf(asActor(() => prices.create({ amount: '-1' })))) as Error;
    expect((negative.cause as { code?: string }).code).toBe('23514');

    // Not through the column helper, which refuses it: an import or a hand-written query.
    const id = Bun.randomUUIDv7();
    const notANumber = (await rejectionOf(
      db.execute(sql`
        insert into test_prices (id, amount, created_by, updated_by)
        values (${id}, 'NaN', 'system', 'system')`),
    )) as Error;
    expect((notANumber.cause as { code?: string }).code).toBe('23514');
  });
});
