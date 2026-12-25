import type postgres from 'postgres';

/** "already exists, skipping" of a schema or table: the migrator creates its own on every run. */
const ALREADY_EXISTS: ReadonlySet<string | undefined> = new Set(['42P06', '42P07']);

/** A message of PostgreSQL as a line; nothing for `… IF NOT EXISTS` that found its object. */
export const noticeLine = (notice: postgres.Notice): string | undefined =>
  ALREADY_EXISTS.has(notice.code) ? undefined : `PostgreSQL ${notice.severity}: ${notice.message}`;
