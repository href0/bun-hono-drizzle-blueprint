import pino from 'pino';

/**
 * Errors as they may be logged: never the values of a query (D86). Drizzle puts the parameters in
 * the message (and so in the stack) of a failed query; PostgreSQL quotes values in `detail`,
 * `where` and some messages. `redact` works on keys, so it cannot remove them from a text.
 *
 * Recognized by shape, not by class: `core` does not depend on the database driver.
 */

/** Fields of a PostgreSQL error that name objects of the schema, never values. */
const POSTGRES_FIELDS = [
  'code',
  'severity',
  'schema_name',
  'table_name',
  'column_name',
  'data_type_name',
  'constraint_name',
] as const;

/**
 * SQLSTATE classes whose messages name schema objects or server states. Any other class is
 * withheld: 22 (data exception) quotes the rejected value, P0 is free text of a function.
 */
const VALUE_FREE_CLASSES: ReadonlySet<string> = new Set([
  '08', // connection
  '23', // integrity constraint (the values are in `detail`)
  '25', // transaction state
  '28', // authorization
  '3D', // unknown database
  '3F', // unknown schema
  '40', // rollback: serialization failure, deadlock
  '42', // syntax error or access rule
  '53', // insufficient resources
  '55', // object state, lock not available
  '57', // operator intervention, query cancelled
]);

/** Of a failed query's text: an insert of 1,000 rows is over 70 KB of `($1, $2), …`. */
const MAX_QUERY_LENGTH = 2_000;

const shortQuery = (query: string): string =>
  query.length <= MAX_QUERY_LENGTH
    ? query
    : `${query.slice(0, MAX_QUERY_LENGTH)}… (${String(query.length - MAX_QUERY_LENGTH)} more characters)`;

type PostgresFields = Partial<Record<(typeof POSTGRES_FIELDS)[number], string>>;

interface PostgresErrorLike extends Error {
  code: string;
  routine?: unknown;
}

interface QueryErrorLike extends Error {
  query: string;
  params: unknown;
}

const isPostgresError = (error: Error): error is PostgresErrorLike =>
  'severity' in error && 'code' in error && typeof error.code === 'string';

const isQueryError = (error: Error): error is QueryErrorLike =>
  'params' in error && 'query' in error && typeof error.query === 'string';

const postgresFieldsOf = (error: PostgresErrorLike): PostgresFields => {
  const source = error as unknown as Record<string, unknown>;
  return Object.fromEntries(
    POSTGRES_FIELDS.filter((field) => typeof source[field] === 'string').map((field) => [
      field,
      source[field],
    ]),
  );
};

/** A function may raise any SQLSTATE with its own text, hence the check of `routine`. */
const postgresMessage = (error: PostgresErrorLike): string =>
  VALUE_FREE_CLASSES.has(error.code.slice(0, 2)) && error.routine !== 'exec_stmt_raise'
    ? error.message
    : `PostgreSQL error ${error.code} (message withheld: it may contain a value)`;

/** Message of an error thrown while a query was sent: the driver may quote a parameter in it. */
const driverMessage = (error: Error, params: readonly unknown[]): string => {
  const quotesParameter = params.some((param) => {
    const text = String(param);
    return text !== '' && error.message.includes(text);
  });
  if (!quotesParameter) return error.message;
  const code = 'code' in error && typeof error.code === 'string' ? ` ${error.code}` : '';
  return `${error.name}${code} (message withheld: it contains a query parameter)`;
};

/** The frames of `error.stack` under a new message; none when the old message cannot be cut out. */
const stackWith = (error: Error, message: string): string => {
  const header = `${error.name}: ${message}`;
  const stack = error.stack ?? '';
  const start = stack.indexOf(error.message);
  return start === -1 ? header : header + stack.slice(start + error.message.length);
};

/** A copy with only `message`, `stack` and `fields`; the prototype keeps the logged `type`. */
const bareCopy = (error: Error, message: string, fields: Record<string, unknown>): Error =>
  Object.assign(Object.create(Object.getPrototypeOf(error) as object) as Error, {
    ...fields,
    message,
    stack: stackWith(error, message),
  });

/** Copies `error` without query values, its causes and nested errors included. */
const withoutQueryValues = (
  error: Error,
  params: readonly unknown[] | undefined,
  ancestors: readonly Error[],
): Error => {
  const path = [...ancestors, error];
  const copyNested = (value: unknown, nestedParams = params): unknown => {
    if (!(value instanceof Error)) return value;
    return path.includes(value) ? undefined : withoutQueryValues(value, nestedParams, path);
  };

  if (isPostgresError(error)) {
    return bareCopy(error, postgresMessage(error), { postgres: postgresFieldsOf(error) });
  }

  if (isQueryError(error)) {
    const own = Array.isArray(error.params) ? (error.params as unknown[]) : [error.params];
    const cause = copyNested(error.cause, own);
    return bareCopy(error, `Failed query: ${shortQuery(error.query)}`, {
      ...(cause instanceof Error ? { cause, ...postgresOf(cause) } : {}),
    });
  }

  if (params !== undefined) {
    const cause = copyNested(error.cause);
    return bareCopy(error, driverMessage(error, params), {
      ...(cause instanceof Error ? { cause, ...postgresOf(cause) } : {}),
    });
  }

  const cause = copyNested(error.cause);
  const copy = Object.create(Object.getPrototypeOf(error) as object) as Error;
  for (const [key, value] of Object.entries(error)) {
    Object.defineProperty(copy, key, {
      value: copyNested(value),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  Object.assign(copy, { message: error.message, stack: error.stack });
  if (cause !== undefined) Object.assign(copy, { cause }, postgresOf(cause));
  if (error instanceof AggregateError) {
    Object.assign(copy, { errors: error.errors.map((nested) => copyNested(nested)) });
  }
  return copy;
};

/** Repeats the fields of a nested PostgreSQL error: Pino logs only message and stack of a cause. */
const postgresOf = (cause: unknown): { postgres?: unknown } =>
  cause instanceof Error && 'postgres' in cause ? { postgres: cause.postgres } : {};

/** Pino serializer of `err`: the standard output of Pino, without query values. */
export const serializeError = (value: unknown): unknown =>
  value instanceof Error
    ? pino.stdSerializers.err(withoutQueryValues(value, undefined, []))
    : value;

/**
 * The message of anything thrown, causes included, without query values. Use it wherever a log
 * line carries only the text of an error that may come from the database.
 */
export const safeErrorMessage = (value: unknown): string =>
  value instanceof Error
    ? pino.stdSerializers.err(withoutQueryValues(value, undefined, [])).message
    : String(value);
