import { describe, expect, it } from 'bun:test';
import { integer } from 'drizzle-orm/pg-core';
import { insertAll, rowsPerInsert } from './bulk-insert';
import { appTable } from './schema/schemas';
import {
  anOrder,
  ORDER_ID,
  testEvents,
  TestEventsRepository,
  TestOrderNotesRepository,
  testOrders,
  TestOrdersRepository,
} from '../../test/helpers/repository-fixtures';
import { createSqlRecorder, rowOf } from '../../test/helpers/sql-recorder';

describe('rowsPerInsert', () => {
  it('1,000 rows, or fewer where so many would exceed the parameters the driver sends', () => {
    const wide = (columns: number) =>
      appTable(
        'test_wide',
        Object.fromEntries(
          Array.from({ length: columns }, (_, index) => [`c${String(index)}`, integer()]),
        ),
      );
    expect(rowsPerInsert(testEvents)).toBe(1000);
    expect(rowsPerInsert(wide(65))).toBe(1000);
    expect(rowsPerInsert(wide(66))).toBe(992);
    // The driver refuses 65,534 parameters.
    for (const columns of [66, 100, 254, 1599]) {
      expect(rowsPerInsert(wide(columns)) * columns).toBeLessThan(65_534);
    }
  });
});

describe('insertAll', () => {
  it('sends as many statements as the rows need, one after another, in order', async () => {
    const recorder = createSqlRecorder();
    const kinds = Array.from({ length: 2001 }, (_, index) => ({ kind: `k${String(index)}` }));
    recorder.respondWith([[1, 'a', null, null]], [[2, 'b', null, null]], [[3, 'c', null, null]]);

    const rows = await insertAll<{ kind: string }>(recorder.txHost, testEvents, kinds);

    expect(recorder.statements.map((statement) => statement.params.length)).toEqual([
      1000, 1000, 1,
    ]);
    expect(recorder.statements.map((statement) => statement.params.at(0))).toEqual([
      'k0',
      'k1000',
      'k2000',
    ]);
    expect(rows.map((row) => row.kind)).toEqual(['a', 'b', 'c']);
  });

  it('sends nothing for no rows', async () => {
    const recorder = createSqlRecorder();
    expect(await insertAll(recorder.txHost, testEvents, [])).toEqual([]);
    expect(recorder.statements).toEqual([]);
  });
});

describe('the bulk methods of the repositories (D122, D123)', () => {
  const recorder = createSqlRecorder();
  const orders = new TestOrdersRepository(recorder.txHost);
  const notes = new TestOrderNotesRepository(recorder.txHost);
  const events = new TestEventsRepository(recorder.txHost);

  // Without the savepoint, statements sent before an error stay when the caller goes on.
  const parent = [rowOf(testOrders, anOrder())];
  it.each([
    ['createMany', [], () => orders.createMany([{ code: 'a' }])],
    ['createManyForParent', parent, () => notes.createManyForParent(ORDER_ID, [{ body: 'a' }])],
    ['appendMany', [], () => events.appendMany([{ kind: 'a' }])],
  ])('%s has a savepoint of its own inside a transaction', async (_name, first, insert) => {
    recorder.reset();
    recorder.respondWith(first);
    await recorder.txHost.run(async () => {
      await insert();
    });

    const sent = recorder.statements.map((statement) => statement.sql.split(' ')[0]);
    expect(sent.slice(0, 2)).toEqual(['BEGIN', 'SAVEPOINT']);
    expect(sent.slice(-3)).toEqual(['insert', 'RELEASE', 'COMMIT']);
  });
});
