import { afterEach, describe, expect, it } from 'bun:test';
import migrationJournal from '../../drizzle/meta/_journal.json';
import { sqlClient } from '../../src/database/connection';
import { resetMigrationTable, runProcess } from '../helpers/integration';

/** The real server (`src/index.ts`) on a database it cannot work with. */

const LAST = migrationJournal.entries.at(-1) ?? { tag: '', when: 0 };

/** Starts the server with other connection parameters; its exit code and last log line. */
const refusedStart = async (parameters: Record<string, string> = {}) => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value);
  const run = await runProcess(['bun', 'src/index.ts'], {
    DATABASE_URL: url.toString(),
    LOG_LEVEL: 'info',
  });
  expect(run.stderr).toBe('');
  return {
    exitCode: run.exitCode,
    fatal: JSON.parse(run.stdout.trim().split('\n').at(-1) ?? '') as Record<string, unknown>,
  };
};

describe('server startup', () => {
  afterEach(resetMigrationTable);

  it('a database that was never migrated: names every migration, exit code 1', async () => {
    await sqlClient`alter schema drizzle rename to drizzle_away`;
    try {
      const { exitCode, fatal } = await refusedStart();
      expect(exitCode).toBe(1);
      expect(fatal).toMatchObject({
        level: 60,
        migrations: { pending: migrationJournal.entries.map((entry) => entry.tag), skipped: [] },
        msg: expect.stringContaining('bun run db:migrate'),
      });
    } finally {
      await sqlClient`alter schema drizzle_away rename to drizzle`;
    }
  });

  it('one migration behind: names it', async () => {
    await sqlClient`delete from drizzle.__drizzle_migrations where created_at = ${LAST.when}`;
    const { exitCode, fatal } = await refusedStart();
    expect(exitCode).toBe(1);
    expect(fatal).toMatchObject({
      migrations: { pending: [LAST.tag], skipped: [] },
      msg: expect.stringContaining(LAST.tag),
    });
  });

  it('a migration passed over, older than the newest applied: says db:migrate cannot help', async () => {
    await sqlClient`delete from drizzle.__drizzle_migrations where created_at = ${LAST.when}`;
    await sqlClient`insert into drizzle.__drizzle_migrations (hash, created_at) values ('other branch', ${LAST.when + 1})`;
    const { exitCode, fatal } = await refusedStart();
    expect(exitCode).toBe(1);
    expect(fatal).toMatchObject({
      migrations: { pending: [], skipped: [LAST.tag] },
      msg: expect.stringContaining('create it again'),
    });
  });

  it('a database ahead of the code passes this check: the next one stops the start', async () => {
    await sqlClient`insert into drizzle.__drizzle_migrations (hash, created_at) values ('newer release', ${LAST.when + 1})`;
    // Another search_path hides every table, so that the server under test ends by itself.
    const { exitCode, fatal } = await refusedStart({ search_path: 'pg_temp' });
    expect(exitCode).toBe(1);
    expect(fatal).toMatchObject({
      level: 60,
      err: expect.stringContaining('relation "permissions" does not exist'),
      msg: expect.stringContaining('permissions in the database could not be read'),
    });
  });

  it('a role that may not read the migration table: names the missing grants', async () => {
    // The owner of the schema can take its own right away; a superuser (CI) is above rights, and
    // becomes a role instead that every PostgreSQL has and that holds none on this schema.
    const [me] = await sqlClient`select rolsuper from pg_roles where rolname = current_user`;
    const superuser = (me as { rolsuper: boolean }).rolsuper;
    if (!superuser) await sqlClient`revoke usage on schema drizzle from current_user`;
    try {
      const { exitCode, fatal } = await refusedStart(superuser ? { role: 'pg_monitor' } : {});
      expect(exitCode).toBe(1);
      expect(fatal).toMatchObject({
        level: 60,
        err: expect.stringContaining('permission denied for schema drizzle'),
        msg: expect.stringContaining('GRANT USAGE ON SCHEMA drizzle'),
      });
    } finally {
      if (!superuser) await sqlClient`grant usage on schema drizzle to current_user`;
    }
  });
});
