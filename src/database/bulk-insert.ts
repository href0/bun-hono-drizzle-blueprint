import { getTableColumns } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { TransactionHost } from './transaction-host';

/** The driver refuses a statement of 65,534 parameters or more; PostgreSQL itself allows 65,535. */
const MAX_PARAMETERS = 65_533;

/**
 * A larger statement is not faster (50,000 rows take as long in parts of 1,000 as of 5,000), but
 * building it holds up every other request: about 18 ms for 1,000 rows, 68 ms for 5,000.
 */
const MAX_ROWS = 1_000;

/** Rows of `table` one INSERT may hold: a row sends at most one parameter per column. */
export const rowsPerInsert = (table: PgTable): number =>
  Math.min(MAX_ROWS, Math.floor(MAX_PARAMETERS / Object.keys(getTableColumns(table)).length));

/**
 * Inserts `values` in as many statements as they need and returns the rows in the same order. Only
 * inside `txHost.runNested()`: that is what makes them all or none (D122).
 */
export const insertAll = async <TRow>(
  txHost: TransactionHost,
  table: PgTable,
  values: readonly Record<string, unknown>[],
): Promise<TRow[]> => {
  const size = rowsPerInsert(table);
  const inserted: TRow[] = [];
  for (let start = 0; start < values.length; start += size) {
    const part = values.slice(start, start + size);
    const rows = await txHost.tx.insert(table).values(part).returning();
    inserted.push(...(rows as TRow[]));
  }
  return inserted;
};
