import { afterEach, describe, expect, it } from 'bun:test';
import postgres from 'postgres';
import migrationJournal from '../../drizzle/meta/_journal.json';
import { sqlClient } from '../../src/database/connection';
import { resetMigrationTable, runProcess } from '../helpers/integration';

/** `bun run db:migrate` against the real database: what it applies, refuses and prints. */

const ENTRIES = migrationJournal.entries;
const LAST = ENTRIES.at(-1) ?? { tag: '', when: 0 };
const migrate = () => runProcess(['bun', 'scripts/migrate.ts']);
const appliedCount = async (): Promise<number> => {
  const [row] = await sqlClient`select count(*)::int as total from drizzle.__drizzle_migrations`;
  return (row as { total: number }).total;
};

/**
 * A second disposable database, without any table. Named and marked like the one of this run
 * (scripts/test-integration.ts), so that a later run drops it if this one is killed.
 */
const createEmptyDatabase = async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  const name = decodeURIComponent(url.pathname.slice(1)).replace(
    /[a-z0-9]+$/,
    Date.now().toString(36),
  );
  const [own] = await sqlClient`
    select shobj_description(oid, 'pg_database') as marker
    from pg_database where datname = current_database()`;
  const marker = (own as { marker: string }).marker.replaceAll("'", "''");
  await sqlClient.unsafe(`create database "${name}"`);
  await sqlClient.unsafe(`comment on database "${name}" is '${marker}'`);
  url.pathname = `/${name}`;
  return { url, drop: () => sqlClient.unsafe(`drop database "${name}" with (force)`) };
};

describe('bun run db:migrate', () => {
  afterEach(resetMigrationTable);

  it('a database that has them all: says so, then syncs the permissions', async () => {
    const run = await migrate();
    expect(run).toMatchObject({ exitCode: 0, stderr: '' });
    expect(run.stdout).toContain('the database has them all');
    expect(run.stdout.trim().split('\n').length).toBeGreaterThan(1);
  });

  it('an empty database: applies them all, prints what PostgreSQL says, syncs the permissions', async () => {
    const { url, drop } = await createEmptyDatabase();
    const database = postgres(url.toString(), { max: 1 });
    try {
      // No migration of the platform warns; at this level PostgreSQL always has something to say.
      url.searchParams.set('client_min_messages', 'debug1');
      const run = await runProcess(['bun', 'scripts/migrate.ts'], { DATABASE_URL: url.toString() });
      expect(run.exitCode).toBe(0);
      expect(run.stdout).toContain(`Migrations: ${String(ENTRIES.length)} applied.`);
      expect(run.stderr).toMatch(/^PostgreSQL \w+: /m);
      const [row] = await database`
        select (select count(*)::int from drizzle.__drizzle_migrations) as migrations,
               (select count(*)::int from permissions) as permissions`;
      expect(row).toMatchObject({ migrations: ENTRIES.length });
      expect((row as { permissions: number }).permissions).toBeGreaterThan(0);
    } finally {
      await database.end();
      await drop();
    }
  });

  it('a migration that fails: prints the statement and the error, applies nothing', async () => {
    // The tables stay, only the notes that the migrations ran are gone: the first one fails again.
    await sqlClient`delete from drizzle.__drizzle_migrations`;
    const run = await migrate();
    expect(run.exitCode).toBe(1);
    expect(run.stdout).toContain(LAST.tag);
    expect(run.stderr).toContain('nothing was applied');
    expect(run.stderr).toContain('Failed query:');
    expect(run.stderr).toContain('already exists');
    // The permission sync did not run after it.
    expect(run.stdout.trim().split('\n')).toHaveLength(1);
    expect(await appliedCount()).toBe(0);
  });

  it('a migration older than the newest applied: refused by name, nothing applied', async () => {
    await sqlClient`delete from drizzle.__drizzle_migrations where created_at = ${LAST.when}`;
    await sqlClient`insert into drizzle.__drizzle_migrations (hash, created_at) values ('other branch', ${LAST.when + 1})`;
    const before = await appliedCount();
    const run = await migrate();
    expect(run).toMatchObject({ exitCode: 1, stdout: '' });
    expect(run.stderr).toContain('Nothing was applied.');
    expect(run.stderr).toContain(LAST.tag);
    expect(await appliedCount()).toBe(before);
  });
});
