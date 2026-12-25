import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { defaultTxHost, type TransactionHost } from './transaction-host';
import { hasSqlState } from './unique-violation';

/** `drizzle/meta/_journal.json`: one entry per migration of this code, written by `db:generate`. */
export interface MigrationJournal {
  readonly entries: readonly { readonly tag: string; readonly when: number }[];
}

/** The migrations of the code that the database has not run, in the order of the journal. */
export interface MigrationGaps {
  /** Newer than everything the database has run: `bun run db:migrate` applies them. */
  readonly pending: readonly string[];
  /**
   * Older than the newest migration the database has run. Drizzle's migrator compares with that one
   * only, so it passes over these without a word, however often it runs (D117).
   */
  readonly skipped: readonly string[];
}

const UNDEFINED_TABLE = '42P01';
const INSUFFICIENT_PRIVILEGE = '42501';

/** The driver returns a `bigint` as text. */
const appliedRowsSchema = z.array(z.object({ appliedWhen: z.coerce.number() }));

/** When each applied migration was generated (`when` in the journal); nothing on a new database. */
const appliedMigrations = async (txHost: TransactionHost): Promise<ReadonlySet<number>> => {
  try {
    const rows: unknown = await txHost.tx.execute(
      sql`select created_at as "appliedWhen" from drizzle.__drizzle_migrations`,
    );
    return new Set(appliedRowsSchema.parse(rows).map((row) => row.appliedWhen));
  } catch (error) {
    // The migrator creates the table on its first run (a missing schema gives the same code).
    if (hasSqlState(error, UNDEFINED_TABLE)) return new Set();
    throw error;
  }
};

/**
 * Compares the migrations of the code with those the database has run (D116), by `when`: what the
 * migrator itself goes by. Every entry counts, not only the last. A migration only the database
 * knows is fine: while a release is deployed the old version runs on the new tables.
 */
export const findMigrationGaps = async (
  journal: MigrationJournal,
  txHost: TransactionHost = defaultTxHost,
): Promise<MigrationGaps> => {
  const applied = await appliedMigrations(txHost);
  const newest = [...applied].reduce((max, when) => Math.max(max, when), -Infinity);
  const missing = journal.entries.filter((entry) => !applied.has(entry.when));
  return {
    pending: missing.filter((entry) => entry.when > newest).map((entry) => entry.tag),
    skipped: missing.filter((entry) => entry.when < newest).map((entry) => entry.tag),
  };
};

/**
 * Why `db:migrate` cannot help with these, and what does. Never the advice to generate them again:
 * they may be on `main` already, and the database of a branch the odd one out.
 */
export const skippedMigrationsMessage = (tags: readonly string[]): string =>
  `${String(tags.length)} migration(s) are older than the newest one the database has run, so they ` +
  `would never be applied: ${tags.join(', ')}. Your own development database: create it again. ` +
  'Any other database: docs/standards/database.md §4.';

/** What the server logs before it refuses to start; nothing when the database has every migration. */
export const migrationGapsMessage = ({ pending, skipped }: MigrationGaps): string | undefined => {
  const parts = [
    ...(skipped.length > 0 ? [skippedMigrationsMessage(skipped)] : []),
    ...(pending.length > 0
      ? [
          `${String(pending.length)} migration(s) have not been applied to the database: ` +
            `${pending.join(', ')}. Run "bun run db:migrate".`,
        ]
      : []),
  ];
  return parts.length === 0 ? undefined : `FATAL: ${parts.join(' ')} Server startup aborted.`;
};

/** What the server logs when it cannot tell which migrations the database has run (D118). */
export const migrationsUnreadableMessage = (error: unknown): string =>
  hasSqlState(error, INSUFFICIENT_PRIVILEGE)
    ? 'FATAL: The database role of DATABASE_URL may not read which migrations have run. As the ' +
      'role that runs the migrations: GRANT USAGE ON SCHEMA drizzle TO <role>; ' +
      'GRANT SELECT ON drizzle.__drizzle_migrations TO <role>; Server startup aborted.'
    : 'FATAL: The migrations the database has run could not be read. Server startup aborted.';
