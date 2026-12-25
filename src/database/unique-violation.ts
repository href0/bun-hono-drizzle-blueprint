const UNIQUE_VIOLATION = '23505';

const sqlStateOf = (error: unknown): unknown =>
  typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;

/** True when a database error, or the error it wraps (one level of `cause`), has this SQLSTATE. */
export const hasSqlState = (error: unknown, state: string): boolean =>
  sqlStateOf(error) === state ||
  (typeof error === 'object' &&
    error !== null &&
    sqlStateOf((error as { cause?: unknown }).cause) === state);

/**
 * True for a PostgreSQL unique violation (SQLSTATE 23505) — e.g. two requests creating the same
 * email at once, or restoring a soft-deleted row whose value a live row took meanwhile
 * (`activeUniqueIndex`). Services map it to a `ConflictError`; the driver error itself never
 * reaches the client.
 */
export const isUniqueViolation = (error: unknown): boolean => hasSqlState(error, UNIQUE_VIOLATION);
