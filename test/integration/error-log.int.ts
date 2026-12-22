import { describe, expect, it } from 'bun:test';
import { sql } from 'drizzle-orm';
import pino from 'pino';
import { buildLoggerOptions, safeErrorMessage } from '../../src/core/logger';
import { db, sqlClient } from '../../src/database/connection';
import { UsersRepository } from '../../src/modules/users/users.repository';
import { asActor, INTEGRATION_REQUEST_ID, rejectionOf, unique } from '../helpers/integration';

/**
 * Failed queries of a real PostgreSQL in the log (D86): what the server and the driver put in an
 * error (`detail`, `where`, message, parameters) is only known for sure from the real ones.
 */

const usersRepository = new UsersRepository();

/** The line the application's logger writes for `error` during a request. */
const lineOf = async (error: unknown): Promise<string> => {
  const lines: string[] = [];
  const log = pino(
    buildLoggerOptions(
      { NODE_ENV: 'production', LOG_LEVEL: 'info', APP_NAME: 'sample-app' },
      'UTC',
    ),
    { write: (line: string) => lines.push(line) },
  );
  await asActor(() => {
    log.error({ err: error }, 'Request failed');
    return Promise.resolve();
  });
  return lines.join('');
};

describe('failed queries in the log', () => {
  it('unique violation: SQLSTATE, constraint and request id stay, the email does not', async () => {
    const email = `${unique('ada')}@example.com`;
    const input = { email, fullName: 'Ada', passwordHash: 'not-a-real-hash' };
    await asActor(() => usersRepository.create(input));
    const error = await rejectionOf(asActor(() => usersRepository.create(input)));

    // The raw error does carry the value: otherwise this test would prove nothing.
    expect((error as Error).message).toContain(email);
    expect((error as { cause: { detail: string } }).cause.detail).toContain(email);

    const line = await lineOf(error);
    expect(line).not.toContain(email);
    expect(line).not.toContain('not-a-real-hash');
    expect(safeErrorMessage(error)).not.toContain(email);
    expect(JSON.parse(line)).toMatchObject({
      requestId: INTEGRATION_REQUEST_ID,
      err: {
        type: 'DrizzleQueryError',
        message: expect.stringContaining('insert into "users"'),
        postgres: { code: '23505', table_name: 'users', constraint_name: expect.any(String) },
      },
    });
  });

  it('invalid input: the value PostgreSQL quotes in its message is withheld', async () => {
    const value = unique('not-a-uuid');
    const wrapped = await rejectionOf(db.execute(sql`select ${value}::text::uuid`));
    const raw = await rejectionOf(sqlClient`select ${value}::text::uuid`);

    expect((raw as Error).message).toContain(value);
    for (const error of [wrapped, raw]) {
      const line = await lineOf(error);
      expect(line).not.toContain(value);
      expect(JSON.parse(line)).toMatchObject({ err: { postgres: { code: '22P02' } } });
    }
  });
});
