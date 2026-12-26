import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';

const UNIQUE_VIOLATION = '23505';

/** PostgreSQL cuts longer names off, and reports them cut off. */
const MAX_NAME_LENGTH = 63;

/** Whether a field of a database error, or of the error it wraps (one level of `cause`), is `value`. */
const hasField = (error: unknown, field: 'code' | 'constraint_name', value: string): boolean => {
  const fieldOf = (source: unknown): unknown =>
    typeof source === 'object' && source !== null
      ? (source as Record<string, unknown>)[field]
      : undefined;
  return (
    fieldOf(error) === value ||
    (typeof error === 'object' &&
      error !== null &&
      fieldOf((error as { cause?: unknown }).cause) === value)
  );
};

/** True when a database error, or the error it wraps (one level of `cause`), has this SQLSTATE. */
export const hasSqlState = (error: unknown, state: string): boolean =>
  hasField(error, 'code', state);

/**
 * True for a PostgreSQL unique violation (SQLSTATE 23505) — e.g. two requests creating the same
 * email at once, or restoring a soft-deleted row whose value a live row took meanwhile
 * (`activeUniqueIndex`). Services map it to a `ConflictError`; the driver error itself never
 * reaches the client. With `index`, only a violation of the unique index or constraint of that name.
 */
export const isUniqueViolation = (error: unknown, index?: string): boolean =>
  hasSqlState(error, UNIQUE_VIOLATION) &&
  (index === undefined || hasField(error, 'constraint_name', index.slice(0, MAX_NAME_LENGTH)));

/** The names of what keeps values of `table` unique, its primary key left out. */
export const uniqueIndexNames = (table: PgTable): string[] => {
  const { indexes, uniqueConstraints, columns } = getTableConfig(table);
  return [
    ...indexes.filter((index) => index.config.unique).map((index) => index.config.name),
    ...uniqueConstraints.map((constraint) => constraint.getName()),
    ...columns.filter((column) => column.isUnique).map((column) => column.uniqueName),
  ].filter((name) => name !== undefined);
};
