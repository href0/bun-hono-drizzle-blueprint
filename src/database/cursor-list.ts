import { and, asc, desc, getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { CursorQuery } from '../core/dto/cursor-query.dto';
import type { SortDirection } from '../core/dto/list-query.dto';
import { InternalServerError, ValidationError } from '../core/errors';
import { parseCalendarDate, parseInstant } from '../utils/datetime.util';
import { listCondition } from './list-query';
import { asOneCondition } from './row-scope';

/**
 * A cursor list (D120) as SQL: instead of counting off the pages before it, a page starts after the
 * last row of the previous one, `(sort column, id) < (value, id)`. With an index on those columns
 * page 10,000 costs as much as page 1, and a row that arrives in between moves nothing.
 *
 * The cursor holds that position and nothing else, and is not signed: the scope, the parent and
 * the filters are applied to every page, so a cursor somebody made up opens no row. What it holds
 * is checked against the columns before it reaches SQL, so a broken one is a 400 and not a 500.
 */

/**
 * Never empty: PostgreSQL compares nothing with `NULL`, so such rows would drop out of the list.
 * What no type can say: it keeps its value. A row whose sort value changes between two pages is
 * missed or comes twice. `updatedAt` is refused for that; any other field is for the review (R85).
 */
export type CursorColumn = AnyPgColumn<{ notNull: true }>;

/** The allowlist of a cursor list, like `ListColumns`: one of `sort` at a time, each indexed. */
export interface CursorColumns<TField extends string> {
  sort: Readonly<Record<TField, CursorColumn>>;
  search?: readonly AnyPgColumn[];
}

export interface CursorPage<TRow> {
  rows: TRow[];
  /** `null` on the last page. */
  nextCursor: string | null;
}

interface CursorKey {
  column: AnyPgColumn;
  property: string;
  accepts: (value: unknown) => boolean;
}

/** The columns a page is ordered by, all in one direction, ending with the unique `id`. */
interface CursorOrder {
  keys: readonly CursorKey[];
  direction: SortDirection;
  /** Written into the cursor: one of another order is refused. */
  name: string;
}

/** `true` when `read` takes the text without throwing. */
const readable = (read: () => unknown): boolean => {
  try {
    read();
    return true;
  } catch {
    return false;
  }
};

/** PostgreSQL knows no year 0; a longer year or more than microseconds is not written by us. */
const INSTANT = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const INT4_MAX = 2 ** 31 - 1;
const MAX_TEXT_COLUMN = 255;

/**
 * Whether a value from a cursor is one `column` can hold, by the column's SQL type; `undefined` for
 * a type a cursor list cannot be ordered by.
 */
const checkOf = (column: AnyPgColumn): ((value: unknown) => boolean) | undefined => {
  const type = column.getSQLType();
  if (type === 'timestamp with time zone') {
    return (value) =>
      typeof value === 'string' && INSTANT.test(value) && readable(() => parseInstant(value));
  }
  if (type === 'date') {
    return (value) =>
      typeof value === 'string' &&
      !value.startsWith('0000') &&
      readable(() => parseCalendarDate(value));
  }
  if (type === 'uuid') return (value) => typeof value === 'string' && UUID.test(value);
  if (type === 'integer') {
    return (value) =>
      Number.isInteger(value) && Number(value) <= INT4_MAX && Number(value) >= -INT4_MAX - 1;
  }
  // `mode: 'bigint'` reads a JS bigint, which JSON cannot hold.
  if (type === 'bigint' && column.dataType === 'number') {
    return (value) => Number.isSafeInteger(value);
  }
  if (type.startsWith('numeric(')) {
    // The column's own check (`exactDecimal`): the digits fit, nothing would be rounded.
    return (value) => typeof value === 'string' && readable(() => column.mapToDriverValue(value));
  }
  const length = Number(/^varchar\((\d+)\)$/.exec(type)?.[1]);
  if (length <= MAX_TEXT_COLUMN) {
    // PostgreSQL text cannot hold the NUL character.
    return (value) => typeof value === 'string' && !value.includes('\0');
  }
  return undefined;
};

const keyOf = (table: PgTable, column: AnyPgColumn): CursorKey => {
  const property = Object.entries(getTableColumns(table)).find(
    ([, candidate]) => candidate === column,
  )?.[0];
  if (property === 'updatedAt') {
    throw new InternalServerError(
      `A cursor list cannot be ordered by "${column.name}": it changes with every update, and a row that changes between two pages is missed or comes twice`,
    );
  }
  const accepts = checkOf(column);
  if (property === undefined || accepts === undefined) {
    throw new InternalServerError(
      `A cursor list cannot be ordered by "${column.name}" (${column.getSQLType()}): it takes a column of its own table that is an instant, a date, a uuid, an integer (a bigint in mode "number"), an exact decimal or a varchar of at most ${String(MAX_TEXT_COLUMN)}`,
    );
  }
  return { column, property, accepts };
};

const orderOf = (
  table: PgTable & { id: AnyPgColumn },
  sortColumn: AnyPgColumn | undefined,
  direction: SortDirection,
): CursorOrder => {
  const columns = sortColumn === undefined ? [table.id] : [sortColumn, table.id];
  const keys = columns.map((column) => keyOf(table, column));
  const names = columns.map((column) => column.name).join(',');
  return { keys, direction, name: `${direction === 'desc' ? '-' : ''}${names}` };
};

/** `[order, value…]` as the driver writes the values: an instant keeps its microseconds. */
const encodeCursor = (row: Readonly<Record<string, unknown>>, order: CursorOrder): string =>
  Buffer.from(
    JSON.stringify([
      order.name,
      ...order.keys.map(({ column, property }) => column.mapToDriverValue(row[property])),
    ]),
  ).toString('base64url');

const parseCursor = (cursor: string): unknown => {
  const bytes = Buffer.from(cursor, 'base64url');
  // Buffer.from() drops what is not base64url without a word.
  if (bytes.toString('base64url') !== cursor) return undefined;
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
};

/** The values of a cursor of this order; anything else is a 400 that names the parameter. */
const decodeCursor = (cursor: string, order: CursorOrder): unknown[] => {
  const content = parseCursor(cursor);
  if (Array.isArray(content) && content.length === order.keys.length + 1) {
    const [name, ...values] = content as unknown[];
    if (name === order.name && order.keys.every((key, index) => key.accepts(values[index]))) {
      return values;
    }
  }
  throw new ValidationError(undefined, {
    details: [
      {
        field: 'cursor',
        message:
          'Not a cursor of this list in this order; leave it out to start from the first page',
      },
    ],
  });
};

/**
 * The rows after a position. A row comparison, not `a < x OR (a = x AND id < y)`: PostgreSQL starts
 * reading the index there, while the `OR` reads every row before it.
 */
const afterCursor = (cursor: string, order: CursorOrder): SQL => {
  const columns = order.keys.map(({ column }) => sql`${column}`);
  const values = decodeCursor(cursor, order).map((value) => sql`${value}`);
  const comma = sql`, `;
  return sql`(${sql.join(columns, comma)}) ${order.direction === 'desc' ? sql`<` : sql`>`} (${sql.join(values, comma)})`;
};

/** A page of a cursor list: one row more than asked tells whether another page follows. */
export const cursorPage = async <TRow extends Readonly<Record<string, unknown>>>({
  query,
  columns,
  table,
  newestBy,
  where,
  page,
}: {
  query: CursorQuery;
  columns: CursorColumns<string>;
  table: PgTable & { id: AnyPgColumn };
  /** Without `sort`: newest first by this column, or by `id` alone. */
  newestBy?: AnyPgColumn;
  where?: SQL;
  page: (request: { orderBy: SQL[]; where: SQL | undefined; perPage: number }) => Promise<TRow[]>;
}): Promise<CursorPage<TRow>> => {
  // The whole allowlist, not only the column asked for: a wrong one fails on the first request of
  // the list, not on the day a client sorts by it.
  for (const column of Object.values<CursorColumn>(columns.sort)) keyOf(table, column);
  const sort = query.sort?.at(0);
  const order = orderOf(
    table,
    sort === undefined ? newestBy : columns.sort[sort.field],
    sort?.direction ?? 'desc',
  );
  const after = query.cursor === undefined ? undefined : afterCursor(query.cursor, order);
  const found = await page({
    orderBy: order.keys.map(({ column }) => (order.direction === 'desc' ? desc : asc)(column)),
    // One unit: a raw `or` in it would undo the position, and the list would never end.
    where: and(listCondition(query, columns, asOneCondition(where)), after),
    perPage: query.perPage + 1,
  });
  const rows = found.slice(0, query.perPage);
  const last = rows.at(-1);
  const more = found.length > rows.length && last !== undefined;
  return { rows, nextCursor: more ? encodeCursor(last, order) : null };
};
