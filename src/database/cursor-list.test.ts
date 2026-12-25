import { describe, expect, it } from 'bun:test';
import { sql, type SQL } from 'drizzle-orm';
import {
  bigint,
  boolean,
  integer,
  PgDialect,
  text,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { MAX_CURSOR_LENGTH } from '../core/dto/cursor-query.dto';
import type { SortDirection } from '../core/dto/list-query.dto';
import { InternalServerError, ValidationError } from '../core/errors';
import { parseCalendarDate, parseInstant } from '../utils/datetime.util';
import { cursorPage, type CursorColumns, type CursorPage } from './cursor-list';
import {
  calendarDate,
  exactDecimal,
  instant,
  sequentialPrimaryKey,
  uuidPrimaryKey,
} from './schema/columns';
import { appTable } from './schema/schemas';

/** A column of every type a cursor list can be ordered by, of three it cannot, and `updatedAt`. */
const things = appTable('test_things', {
  id: uuidPrimaryKey(),
  seenAt: instant('seen_at').notNull(),
  dueDate: calendarDate('due_date').notNull(),
  rank: integer('rank').notNull(),
  price: exactDecimal('price', { precision: 6, scale: 2 }).notNull(),
  code: varchar('code', { length: 50 }).notNull(),
  remark: text('remark').notNull(),
  isOpen: boolean('is_open').notNull(),
  total: bigint('total', { mode: 'bigint' }).notNull(),
  note: varchar('note', { length: 50 }),
  updatedAt: instant('updated_at').notNull(),
});
const events = appTable('test_cursor_events', { id: sequentialPrimaryKey() });

const ID = '0192f1d0-0000-7000-8000-000000000001';
const thing = {
  id: ID,
  seenAt: parseInstant('2026-10-05T03:00:00.123456Z'),
  dueDate: parseCalendarDate('2026-10-06'),
  rank: 7,
  price: '12.50',
  code: "O'Brien 🙂",
  remark: 'x',
  isOpen: true,
  total: 5n,
  note: null,
};

type Field = 'seenAt' | 'dueDate' | 'rank' | 'price' | 'code';
const columns: CursorColumns<Field> = {
  sort: {
    seenAt: things.seenAt,
    dueDate: things.dueDate,
    rank: things.rank,
    price: things.price,
    code: things.code,
  },
  search: [things.code],
};

interface Asked {
  sql: string | undefined;
  params: unknown[];
  order: string[];
  perPage: number;
}
const dialect = new PgDialect();
const render = (part: SQL) => dialect.sqlToQuery(part);

/** Runs a page over `found` and tells what the repository was asked for. */
const run = async (
  query: { cursor?: string; sort?: [string, SortDirection]; q?: string; perPage?: number },
  found: Record<string, unknown>[] = [],
  allowed: CursorColumns<string> = columns,
  filter?: SQL,
): Promise<CursorPage<Record<string, unknown>> & { asked: Asked }> => {
  let asked: Asked | undefined;
  const result = await cursorPage({
    query: {
      perPage: query.perPage ?? 1,
      cursor: query.cursor,
      q: query.q,
      ...(query.sort === undefined
        ? {}
        : { sort: [{ field: query.sort[0], direction: query.sort[1] }] }),
    },
    columns: allowed,
    table: things,
    newestBy: things.seenAt,
    where: filter,
    page: async ({ orderBy, where, perPage }) => {
      const condition = where === undefined ? undefined : render(where);
      asked = {
        sql: condition?.sql,
        params: condition?.params ?? [],
        order: orderBy.map((part) => render(part).sql),
        perPage,
      };
      return found;
    },
  });
  if (asked === undefined) throw new Error('no page was read');
  return { ...result, asked };
};

const failureOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );
const cursorOf = (content: unknown): string =>
  Buffer.from(JSON.stringify(content)).toString('base64url');
const contentOf = (cursor: string | null): unknown =>
  JSON.parse(Buffer.from(cursor ?? '', 'base64url').toString()) as unknown;

describe('cursorPage (D120)', () => {
  it('reads one row more than asked: it tells of a next page and is not answered', async () => {
    const second = { ...thing, id: ID.replace(/1$/, '2') };
    const first = await run({}, [thing, second]);

    expect(first.asked).toEqual({
      sql: undefined,
      params: [],
      order: ['"test_things"."seen_at" desc', '"test_things"."id" desc'],
      perPage: 2,
    });
    expect(first.rows).toEqual([thing]);
    // Microseconds: the wire form of the instant would skip the rows of the same millisecond.
    expect(contentOf(first.nextCursor)).toEqual(['-seen_at,id', '2026-10-05T03:00:00.123456Z', ID]);

    expect((await run({}, [thing])).nextCursor).toBeNull();
    expect(await run({}, [])).toMatchObject({ rows: [], nextCursor: null });
  });

  it('goes on after the last row, in the direction of the sort', async () => {
    const { nextCursor } = await run({}, [thing, thing]);
    const down = await run({ cursor: nextCursor ?? '' });
    expect(down.asked).toMatchObject({
      sql: '("test_things"."seen_at", "test_things"."id") < ($1, $2)',
      params: ['2026-10-05T03:00:00.123456Z', ID],
    });

    const ascending = await run({ sort: ['rank', 'asc'] }, [thing, thing]);
    const up = await run({ sort: ['rank', 'asc'], cursor: ascending.nextCursor ?? '' });
    expect(up.asked).toMatchObject({
      sql: '("test_things"."rank", "test_things"."id") > ($1, $2)',
      params: [7, ID],
      order: ['"test_things"."rank" asc', '"test_things"."id" asc'],
    });
  });

  it('the default order and the same one asked for share their cursors', async () => {
    const { nextCursor } = await run({}, [thing, thing]);
    expect((await run({ sort: ['seenAt', 'desc'], cursor: nextCursor ?? '' })).rows).toEqual([]);
  });

  it('keeps every value as the column stores it, through a cursor and back', async () => {
    const stored: [Field, unknown][] = [
      ['seenAt', '2026-10-05T03:00:00.123456Z'],
      ['dueDate', '2026-10-06'],
      ['rank', 7],
      ['price', '12.50'],
      ['code', "O'Brien 🙂"],
    ];
    for (const [field, value] of stored) {
      const { nextCursor } = await run({ sort: [field, 'desc'] }, [thing, thing]);
      const next = await run({ sort: [field, 'desc'], cursor: nextCursor ?? '' });
      expect(next.asked.params).toEqual([value, ID]);
    }
  });

  it('the longest text a column can hold still fits the cursor parameter', async () => {
    const wide = appTable('test_wide', {
      id: uuidPrimaryKey(),
      title: varchar('title', { length: 255 }).notNull(),
    });
    // An emoji is four bytes, a control character six in JSON.
    for (const character of ['🙂', '\u0001']) {
      const { nextCursor } = await cursorPage({
        query: { perPage: 1, sort: [{ field: 'title', direction: 'asc' }] },
        columns: { sort: { title: wide.title } },
        table: wide,
        page: async () =>
          Array.from({ length: 2 }, () => ({ id: ID, title: character.repeat(255) })),
      });
      expect(nextCursor?.length).toBeLessThanOrEqual(MAX_CURSOR_LENGTH);
    }
  });

  it('joins q and the filters with the position', async () => {
    const { nextCursor } = await run({}, [thing, thing]);
    const { asked } = await run({ q: 'a_b', cursor: nextCursor ?? '' });
    expect(asked.sql).toBe(
      '("test_things"."code" ilike $1 and ("test_things"."seen_at", "test_things"."id") < ($2, $3))',
    );
    expect(asked.params[0]).toBe('%a\\_b%');
    expect(await failureOf(run({ q: 'x' }, [], { sort: columns.sort }))).toBeInstanceOf(
      InternalServerError,
    );
  });

  it('keeps a raw condition one unit: its `or` would undo the position', async () => {
    const { nextCursor } = await run({}, [thing, thing]);
    const { asked } = await run({ cursor: nextCursor ?? '' }, [], columns, sql`a or b`);
    expect(asked.sql).toBe(
      '((a or b) and ("test_things"."seen_at", "test_things"."id") < ($1, $2))',
    );
  });

  it('orders by id alone where the repository names no other column', async () => {
    const read = (cursor?: string) => {
      let condition: SQL | undefined;
      const page = cursorPage({
        query: { perPage: 1, cursor },
        columns: { sort: {} },
        table: events,
        page: async ({ where }) => {
          condition = where;
          return [{ id: 9 }, { id: 8 }];
        },
      });
      return page.then(({ nextCursor }) => ({
        nextCursor,
        where: condition === undefined ? undefined : render(condition),
      }));
    };
    const first = await read();
    expect(contentOf(first.nextCursor)).toEqual(['-id', 9]);
    expect((await read(first.nextCursor ?? '')).where).toMatchObject({
      sql: '("test_cursor_events"."id") < ($1)',
      params: [9],
    });
    expect(await failureOf(read(cursorOf(['-id', 2 ** 60])))).toBeInstanceOf(ValidationError);
  });
});

describe('a cursor that is not ours is a 400 that names it, before any query', () => {
  const NAME = {
    seenAt: 'seen_at',
    dueDate: 'due_date',
    rank: 'rank',
    price: 'price',
    code: 'code',
  };
  const refused: [string, Field, string][] = [
    ['not base64url', 'seenAt', 'a+b/='],
    [
      'one of ours with a stray character',
      'seenAt',
      `${cursorOf(['-seen_at,id', '2026-10-05T03:00:00Z', ID])}!`,
    ],
    ['not JSON', 'seenAt', Buffer.from('nope').toString('base64url')],
    ['no list', 'seenAt', cursorOf({ a: 1 })],
    ['too short', 'seenAt', cursorOf(['-seen_at,id', '2026-10-05T03:00:00Z'])],
    ['too long', 'seenAt', cursorOf(['-seen_at,id', '2026-10-05T03:00:00Z', ID, 1])],
    ['another column', 'seenAt', cursorOf(['-rank,id', 7, ID])],
    ['the other direction', 'seenAt', cursorOf(['seen_at,id', '2026-10-05T03:00:00Z', ID])],
    ['an id that is none', 'seenAt', cursorOf(['-seen_at,id', '2026-10-05T03:00:00Z', 'x'])],
    ...(
      [
        ['seenAt', 'yesterday'],
        ['seenAt', '2026-13-05T03:00:00Z'],
        ['seenAt', '2026-10-05T03:00:00'],
        ['seenAt', '0000-01-01T00:00:00Z'],
        ['seenAt', '+012026-10-05T03:00:00Z'],
        ['seenAt', 5],
        ['dueDate', '2026-02-30'],
        ['dueDate', '0000-01-01'],
        ['dueDate', 20261005],
        ['rank', '7'],
        ['rank', 1.5],
        ['rank', 2 ** 31],
        ['rank', -(2 ** 31) - 1],
        ['rank', null],
        ['price', '12.505'],
        ['price', '99999.00'],
        ['price', 'NaN'],
        ['price', 12.5],
        ['code', 'a\0b'],
        ['code', ['a']],
      ] as [Field, unknown][]
    ).map(([field, value]): [string, Field, string] => [
      `${field} = ${JSON.stringify(value)}`,
      field,
      cursorOf([`-${NAME[field]},id`, value, ID]),
    ]),
  ];

  it.each(refused)('%s', async (_label, field, cursor) => {
    const error = await failureOf(run({ sort: [field, 'desc'], cursor }));
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).details).toEqual([
      {
        field: 'cursor',
        message: expect.stringContaining('Not a cursor of this list in this order') as string,
      },
    ]);
  });
});

describe('a column a cursor list cannot be ordered by', () => {
  const by = (column: AnyPgColumn): CursorColumns<string> => ({
    sort: { it: column as CursorColumns<string>['sort'][string] },
  });

  it.each([
    ['text without a length', things.remark],
    ['a boolean', things.isOpen],
    ['a bigint read as a JS bigint', things.total],
    ['a column of another table', events.id],
    ['the time of the last change', things.updatedAt],
  ])('%s fails on the first request, whatever it sorts by', async (_label, column) => {
    expect(await failureOf(run({ sort: ['it', 'asc'] }, [], by(column)))).toBeInstanceOf(
      InternalServerError,
    );
    expect(await failureOf(run({}, [], by(column)))).toBeInstanceOf(InternalServerError);
  });

  it('a column that may be empty does not compile', () => {
    // @ts-expect-error -- rows without a value would drop out of the list
    const wrong: CursorColumns<'note'> = { sort: { note: things.note } };
    expect(wrong.sort.note.notNull).toBe(false);
  });
});
