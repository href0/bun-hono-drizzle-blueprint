/**
 * The schema conventions (R25) on every table exported from the schema barrel — the tables
 * drizzle-kit migrates. The check and the proof that each rule fires on a broken table:
 * test/helpers/table-conventions.ts and its test.
 */
import { describe, expect, it } from 'bun:test';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { schemaViolations } from '../../../test/helpers/table-conventions';
import * as schema from './index';
import { APPEND_ONLY_TABLES } from './append-only-tables';
import { PERMANENT_UNIQUE_INDEXES } from './permanent-unique-indexes';

const columnNames = (columns: readonly unknown[]): string[] =>
  columns.map((column) => (column as { name?: unknown }).name).map(String);

describe('schema conventions (every exported table)', () => {
  it('hold for every table, and both lists of exceptions are free of stale entries', () => {
    expect(
      schemaViolations(schema, {
        appendOnlyTables: APPEND_ONLY_TABLES,
        permanentUniqueIndexes: PERMANENT_UNIQUE_INDEXES,
      }),
    ).toEqual([]);
  });

  it('keep record_changes partition-ready', () => {
    const config = getTableConfig(schema.recordChanges);
    expect(config.primaryKeys.map((key) => columnNames(key.columns))).toEqual([
      ['id', 'changed_at'],
    ]);
    expect(config.foreignKeys).toEqual([]);
    expect(config.uniqueConstraints).toEqual([]);
    expect(config.indexes.filter((index) => index.config.unique)).toEqual([]);
    expect(config.checks.map((check) => check.name).sort()).toEqual([
      'record_changes_action_check',
      'record_changes_parent_check',
    ]);
  });
});

describe('auth_refresh_tokens (docs/standards/auth-and-inbound.md §2)', () => {
  const config = getTableConfig(schema.authRefreshTokens);
  const leadingColumns = config.indexes.map((index) => columnNames(index.config.columns).at(0));

  it('indexes user_id (foreign key) and family_id (reuse detection revokes a whole family)', () => {
    expect(leadingColumns).toEqual(expect.arrayContaining(['user_id', 'family_id']));
    expect(columnNames(config.foreignKeys.flatMap((key) => key.reference().columns))).toEqual([
      'user_id',
    ]);
  });

  it('finds a token only by its unique SHA-256 hex', () => {
    const tokenHash = config.columns.find((column) => column.name === 'token_hash');

    expect(tokenHash?.getSQLType()).toBe('char(64)');
    expect(tokenHash?.isUnique).toBe(true);
    expect(config.columns.map((column) => column.name)).not.toContain('token');
  });
});
