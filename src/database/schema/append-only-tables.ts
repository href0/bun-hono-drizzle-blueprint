import { PLATFORM_APPEND_ONLY_TABLES } from './platform-append-only-tables';

/**
 * The only tables allowed to use `sequentialPrimaryKey()` (bigint identity), each with the reason.
 *
 * Everything else uses `uuidPrimaryKey()` (UUID v7). Sequential ids are for high-volume,
 * append-only records — audit trails, logs, history — that are never addressed by id in a public
 * URL. The list is the project's (D105): its own tables next to those of the platform. The schema
 * convention test (schema-conventions.test.ts) fails for an unlisted table using a sequential key
 * and for a listed table that does not use one (stale entry).
 */
export const APPEND_ONLY_TABLES: Readonly<Record<string, string>> = {
  ...PLATFORM_APPEND_ONLY_TABLES,
};
