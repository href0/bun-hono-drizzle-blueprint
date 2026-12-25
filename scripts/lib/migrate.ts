import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import migrationJournal from '../../drizzle/meta/_journal.json';
import { noticeLine } from './postgres-notice';
import { safeErrorReport } from './safe-error';

const MIGRATIONS = resolve(import.meta.dir, '../../drizzle');

/**
 * Applies the migrations of `drizzle/` to DATABASE_URL, all in one transaction, and prints what it
 * does; false when nothing was applied because of an error. `drizzle-kit migrate` ends with code 1
 * and no message when a migration fails. The modules that read the configuration are imported only
 * here, after the command line was read.
 */
export const runMigrations = async (): Promise<boolean> => {
  // The project's barrel first, like scripts/lib/sync-permissions.ts (D102).
  const { databaseConfig } = await import('../../src/config');
  const { findMigrationGaps, skippedMigrationsMessage } =
    await import('../../src/database/migration-gaps');
  const transactions = await import('../../src/database/transaction-host');
  const schema = await import('../../src/database/schema');

  // A connection of its own: the pool of the app prints PostgreSQL's messages as raw objects.
  const client = postgres(databaseConfig.DATABASE_URL, {
    max: 1,
    connection: { timezone: 'UTC' }, // like src/database/connection.ts (D13)
    onnotice: (notice) => {
      const line = noticeLine(notice);
      if (line !== undefined) console.warn(line);
    },
  });
  const database = drizzle(client, { schema });
  try {
    const gaps = await findMigrationGaps(
      migrationJournal,
      new transactions.TransactionHost(database),
    );
    if (gaps.skipped.length > 0) {
      console.error(`Nothing was applied. ${skippedMigrationsMessage(gaps.skipped)}`);
      return false;
    }
    if (gaps.pending.length === 0) {
      console.log('Migrations: the database has them all.');
      return true;
    }
    console.log(`Migrations to apply: ${gaps.pending.join(', ')}`);
    await migrate(database, { migrationsFolder: MIGRATIONS });
    console.log(`Migrations: ${String(gaps.pending.length)} applied.`);
    return true;
  } catch (error) {
    console.error(`The migrations failed, nothing was applied.\n${safeErrorReport(error)}`);
    return false;
  } finally {
    await client.end();
  }
};
