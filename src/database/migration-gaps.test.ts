import { beforeEach, describe, expect, it } from 'bun:test';
import { createSqlRecorder } from '../../test/helpers/sql-recorder';
import {
  findMigrationGaps,
  migrationGapsMessage,
  migrationsUnreadableMessage,
  type MigrationJournal,
} from './migration-gaps';

const JOURNAL: MigrationJournal = {
  entries: [
    { tag: '0000_first', when: 100 },
    { tag: '0001_second', when: 200 },
    { tag: '0002_third', when: 300 },
  ],
};

/** A `TransactionHost` whose every query fails like the driver under Drizzle: the code is in `cause`. */
const failingHost = (code: string) => {
  const recorder = createSqlRecorder();
  const execute = () => Promise.reject(new Error('Failed query', { cause: { code } }));
  Object.defineProperty(recorder.txHost, 'tx', { value: { execute } });
  return recorder.txHost;
};

describe('findMigrationGaps (D116, D117)', () => {
  const recorder = createSqlRecorder();
  const gapsWhenApplied = (...when: number[]) => {
    // The driver returns bigint as text.
    recorder.respondWith(when.map((value) => ({ appliedWhen: String(value) })) as never);
    return findMigrationGaps(JOURNAL, recorder.txHost);
  };

  beforeEach(() => {
    recorder.reset();
  });

  it('finds nothing when every migration of the code was applied', async () => {
    expect(await gapsWhenApplied(100, 200, 300)).toEqual({ pending: [], skipped: [] });
    expect(recorder.statements.map((statement) => statement.sql)).toEqual([
      'select created_at as "appliedWhen" from drizzle.__drizzle_migrations',
    ]);
  });

  it('names what the next db:migrate applies', async () => {
    expect(await gapsWhenApplied(100)).toEqual({
      pending: ['0001_second', '0002_third'],
      skipped: [],
    });
  });

  it('names apart what db:migrate would pass over: older than the newest applied', async () => {
    expect(await gapsWhenApplied(100, 300)).toEqual({ pending: [], skipped: ['0001_second'] });
    expect(await gapsWhenApplied(100, 250)).toEqual({
      pending: ['0002_third'],
      skipped: ['0001_second'],
    });
  });

  it('accepts a database that is ahead of the code', async () => {
    expect(await gapsWhenApplied(100, 200, 300, 400)).toEqual({ pending: [], skipped: [] });
  });

  it('a migration table without rows, or no table at all: everything is pending', async () => {
    const everything = { pending: ['0000_first', '0001_second', '0002_third'], skipped: [] };
    expect(await gapsWhenApplied()).toEqual(everything);
    expect(await findMigrationGaps(JOURNAL, failingHost('42P01'))).toEqual(everything);
  });

  it('passes on any other error: the state of the database is unknown', async () => {
    let error: unknown;
    try {
      await findMigrationGaps(JOURNAL, failingHost('42501'));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
  });
});

describe('what the server logs', () => {
  it('nothing without gaps', () => {
    expect(migrationGapsMessage({ pending: [], skipped: [] })).toBeUndefined();
  });

  it('pending: the names and the command', () => {
    const text = migrationGapsMessage({ pending: ['0002_third'], skipped: [] });
    expect(text).toBe(
      'FATAL: 1 migration(s) have not been applied to the database: 0002_third. ' +
        'Run "bun run db:migrate". Server startup aborted.',
    );
  });

  it('skipped: never the advice to run db:migrate, which would not apply them', () => {
    const text = migrationGapsMessage({ pending: [], skipped: ['0001_second'] });
    expect(text).toContain('0001_second');
    expect(text).toContain('create it again');
    expect(text).not.toContain('bun run db:migrate');
  });

  it('both: both', () => {
    const text = migrationGapsMessage({ pending: ['0002_third'], skipped: ['0001_second'] });
    expect(text).toContain('0001_second');
    expect(text).toContain('0002_third');
  });

  it('no privilege: the missing grants (D118); any other error: that it could not be read', () => {
    const denied = migrationsUnreadableMessage(new Error('x', { cause: { code: '42501' } }));
    expect(denied).toContain('GRANT USAGE ON SCHEMA drizzle');
    expect(denied).toContain('GRANT SELECT ON drizzle.__drizzle_migrations');
    expect(migrationsUnreadableMessage(new Error('x'))).toContain('could not be read');
    expect(migrationsUnreadableMessage(new Error('x'))).not.toContain('GRANT');
  });
});
