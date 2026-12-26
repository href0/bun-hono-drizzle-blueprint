import { describe, expect, it } from 'bun:test';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import pino from 'pino';
import postgres from 'postgres';
import { safeErrorMessage } from './error-serializer';
import { buildLoggerOptions } from './logger';

const EMAIL = 'ada@example.com';
const SQL = 'insert into "users" ("email") values ($1)';

/** The lines the application's logger would write. */
const linesOf = (write: (log: pino.Logger) => void): string => {
  const lines: string[] = [];
  write(
    pino(
      buildLoggerOptions(
        { NODE_ENV: 'production', LOG_LEVEL: 'info', APP_NAME: 'sample-app' },
        'UTC',
      ),
      { write: (line: string) => lines.push(line) },
    ),
  );
  return lines.join('');
};

const logged = (err: unknown): { line: string; err: Record<string, unknown> } => {
  const line = linesOf((log) => {
    log.error({ err }, 'Request failed');
  });
  return { line, err: (JSON.parse(line) as { err: Record<string, unknown> }).err };
};

// The published type takes a string; the driver passes the parsed fields of the server's answer.
const PostgresError = postgres.PostgresError as unknown as new (
  fields: Record<string, string>,
) => Error;

const uniqueViolation = (): Error =>
  new PostgresError({
    severity: 'ERROR',
    code: '23505',
    message: 'duplicate key value violates unique constraint "users_email_active_uq"',
    detail: `Key (email)=(${EMAIL}) already exists.`,
    where: `unnamed portal parameter $1 = '${EMAIL}'`,
    table_name: 'users',
    constraint_name: 'users_email_active_uq',
  });

describe('error serializer', () => {
  it('keeps the SQL, SQLSTATE, constraint and frames of a failed query, never its values', () => {
    const { line, err } = logged(new DrizzleQueryError(SQL, [EMAIL], uniqueViolation()));

    expect(line).not.toContain(EMAIL);
    expect(err).toMatchObject({
      type: 'DrizzleQueryError',
      message: `Failed query: ${SQL}: duplicate key value violates unique constraint "users_email_active_uq"`,
      postgres: {
        code: '23505',
        severity: 'ERROR',
        table_name: 'users',
        constraint_name: 'users_email_active_uq',
      },
    });
    expect(err.stack).toContain('error-serializer.test.ts');
    expect(err).not.toHaveProperty('params');
  });

  it('cuts a very long query off, and still names what failed', () => {
    const rows = Array.from({ length: 1000 }, (_, index) => `($${String(index + 1)})`).join(', ');
    const bulk = `${SQL}, ${rows}`;
    const { line, err } = logged(new DrizzleQueryError(bulk, [EMAIL], uniqueViolation()));

    expect(err['message']).toStartWith(`Failed query: ${bulk.slice(0, 2000)}… (`);
    expect(err['message']).toContain(` more characters): duplicate key value violates`);
    expect(err['postgres']).toMatchObject({ constraint_name: 'users_email_active_uq' });
    expect(line.length).toBeLessThan(10_000);
    expect(line).not.toContain(EMAIL);
  });

  it('removes a value that looks like a stack frame', () => {
    const { line } = logged(new DrizzleQueryError(SQL, ['x\n    at secret-value'], undefined));

    expect(line).not.toContain('secret-value');
  });

  it('drops the detail of a PostgreSQL error logged without its wrapper', () => {
    const { line, err } = logged(uniqueViolation());

    expect(line).not.toContain(EMAIL);
    expect(err).toMatchObject({ type: 'PostgresError', postgres: { code: '23505' } });
  });

  it.each([
    [
      'a data exception',
      { code: '22P02', message: `invalid input syntax for type uuid: "${EMAIL}"` },
    ],
    [
      'the text a function raises, whatever its SQLSTATE',
      { code: '23514', message: `rejected ${EMAIL}`, routine: 'exec_stmt_raise' },
    ],
  ])('withholds the message of %s, keeping the SQLSTATE', (_case, fields) => {
    const { line, err } = logged(new PostgresError({ severity: 'ERROR', ...fields }));

    expect(line).not.toContain(EMAIL);
    expect(err.message).toBe(
      `PostgreSQL error ${fields.code} (message withheld: it may contain a value)`,
    );
  });

  it('withholds a driver message only when it quotes a parameter', () => {
    const quoting = Object.assign(new TypeError(`Received ${EMAIL}`), {
      code: 'ERR_INVALID_ARG_TYPE',
    });
    const refused = new Error('connect ECONNREFUSED');

    const withheld = logged(new DrizzleQueryError(SQL, [EMAIL], quoting));
    expect(withheld.line).not.toContain(EMAIL);
    expect(withheld.err.message).toContain('TypeError ERR_INVALID_ARG_TYPE (message withheld');
    expect(logged(new DrizzleQueryError(SQL, ['', EMAIL], refused)).err.message).toBe(
      `Failed query: ${SQL}: connect ECONNREFUSED`,
    );
  });

  it('cleans a failed query nested as cause, field or member of an AggregateError', () => {
    const failed = (): Error => new DrizzleQueryError(SQL, [EMAIL], uniqueViolation());

    const wrapped = logged(new Error('Sync failed', { cause: failed() }));
    const field = logged(Object.assign(new Error('Sync failed'), { original: failed() }));
    const aggregate = logged(new AggregateError([failed(), 'text'], 'Sync failed'));

    for (const { line } of [wrapped, field, aggregate]) {
      expect(line).not.toContain(EMAIL);
      expect(line).toContain('23505');
    }
    expect(wrapped.err).toMatchObject({ postgres: { code: '23505' } });
  });

  it('leaves other errors as Pino writes them, and does not change the error', () => {
    const cause = new Error('inner');
    const error = Object.assign(new Error('outer', { cause }), { status: 502 });
    const { stack } = error;

    expect(logged(error).err).toEqual(
      JSON.parse(JSON.stringify(pino.stdSerializers.err(error))) as Record<string, unknown>,
    );
    expect(error.cause).toBe(cause);
    expect(error.stack).toBe(stack);
  });

  it('survives causes that form a circle, and values that are not errors', () => {
    const error = new Error('loop');
    error.cause = error;

    expect(logged(error).err.message).toBe('loop');
    expect(logged('plain text').err).toEqual('plain text' as never);
  });

  it('covers calls without a message and the key `error`', () => {
    const failed = new DrizzleQueryError(SQL, [EMAIL], uniqueViolation());
    const lines = linesOf((log) => {
      log.error(failed);
      log.error({ err: failed });
      log.error({ error: failed });
    });

    expect(lines).not.toContain(EMAIL);
    expect(lines).toContain(`"msg":"Failed query: `);
  });
});

describe('safeErrorMessage', () => {
  it('returns the message with its causes, without query values', () => {
    const message = safeErrorMessage(new DrizzleQueryError(SQL, [EMAIL], uniqueViolation()));

    expect(message).toStartWith(`Failed query: ${SQL}: duplicate key`);
    expect(message).not.toContain(EMAIL);
    expect(safeErrorMessage(new Error('boom'))).toBe('boom');
    expect(safeErrorMessage('text')).toBe('text');
  });
});
