import { describe, expect, it } from 'bun:test';
import {
  bigint,
  primaryKey,
  serial,
  uniqueIndex,
  uuid,
  varchar,
  type PgTable,
} from 'drizzle-orm/pg-core';
import {
  activeUniqueIndex,
  parentReference,
  sequentialPrimaryKey,
  softDelete,
  uuidPrimaryKey,
} from '../../src/database/schema/columns';
import { users } from '../../src/database/schema/domain/users.schema';
import { appTable } from '../../src/database/schema/schemas';
import { schemaViolations, type ConventionLists } from './table-conventions';

const NO_EXCEPTIONS: ConventionLists = { appendOnlyTables: {}, permanentUniqueIndexes: {} };
const violations = (table: PgTable, lists: Partial<ConventionLists> = {}): string[] =>
  schemaViolations({ table }, { ...NO_EXCEPTIONS, ...lists });

describe('schemaViolations fires on broken tables', () => {
  it('foreign key without an index → names table and column', () => {
    const table = appTable('bad_details', {
      id: uuidPrimaryKey(),
      headerId: parentReference('header_id', () => users.id),
    });

    expect(violations(table)).toEqual([
      'bad_details.header_id: foreign key without an index starting with it',
    ]);
  });

  it('an index that does not START with the foreign key does not count', () => {
    const table = appTable(
      'bad_details',
      {
        id: uuidPrimaryKey(),
        code: varchar('code', { length: 10 }).notNull(),
        headerId: parentReference('header_id', () => users.id),
      },
      (t) => [uniqueIndex('bad_details_code_header_uq').on(t.code, t.headerId)],
    );

    expect(violations(table)).toEqual([
      'bad_details.header_id: foreign key without an index starting with it',
    ]);
  });

  it('sequential id outside APPEND_ONLY_TABLES → names the table', () => {
    const table = appTable('bad_events', { id: sequentialPrimaryKey() });

    expect(violations(table)).toEqual([
      'bad_events: sequential id but not listed in APPEND_ONLY_TABLES',
    ]);
    expect(violations(table, { appendOnlyTables: { bad_events: 'reason' } })).toEqual([]);
  });

  it('an id not built with the helpers', () => {
    const plainUuid = appTable('bad_uuid', { id: uuid('id').primaryKey() });
    const plainBigint = appTable('bad_bigint', {
      id: bigint('id', { mode: 'number' }).primaryKey(),
    });

    expect(violations(plainUuid)).toEqual([
      'bad_uuid.id: not from uuidPrimaryKey() (or sequentialPrimaryKey() for APPEND_ONLY_TABLES)',
    ]);
    expect(violations(plainBigint)).toEqual([
      'bad_bigint.id: not from uuidPrimaryKey() (or sequentialPrimaryKey() for APPEND_ONLY_TABLES)',
    ]);
  });

  it('serial columns', () => {
    const table = appTable('bad_serial', { id: uuidPrimaryKey(), number: serial('number') });

    expect(violations(table)).toEqual([
      'bad_serial.number: serial column (use the column helpers)',
    ]);
  });

  it('plain unique on a soft-deleted table; activeUniqueIndex passes', () => {
    const plain = appTable('bad_soft', {
      id: uuidPrimaryKey(),
      code: varchar('code', { length: 10 }).notNull().unique(),
      ...softDelete(),
    });
    const active = appTable(
      'good_soft',
      { id: uuidPrimaryKey(), code: varchar('code', { length: 10 }).notNull(), ...softDelete() },
      (t) => [activeUniqueIndex('good_soft_code_uq', [t.code], t.deletedAt)],
    );

    expect(violations(plain)).toEqual([
      'bad_soft: plain unique (code) on a soft-deleted table — use activeUniqueIndex()',
    ]);
    expect(violations(active)).toEqual([]);
  });

  it('plain unique index on a soft-deleted table: exempt only when named in the allowlist', () => {
    const table = appTable(
      'perm_soft',
      { id: uuidPrimaryKey(), code: varchar('code', { length: 10 }).notNull(), ...softDelete() },
      (t) => [uniqueIndex('perm_soft_code_uq').on(t.code)],
    );
    const violation =
      'perm_soft: plain unique (perm_soft_code_uq) on a soft-deleted table — use activeUniqueIndex()';

    expect(violations(table)).toEqual([violation]);
    expect(violations(table, { permanentUniqueIndexes: { perm_soft_code_uq: 'reason' } })).toEqual(
      [],
    );
    expect(violations(table, { permanentUniqueIndexes: { other_uq: 'reason' } })).toContain(
      violation,
    );
  });

  it('an unnamed unique index is never exempt, whatever the list says', () => {
    const table = appTable(
      'bad_soft',
      { id: uuidPrimaryKey(), code: varchar('code', { length: 10 }).notNull(), ...softDelete() },
      (t) => [uniqueIndex().on(t.code)],
    );

    expect(violations(table, { permanentUniqueIndexes: { code: 'reason' } })).toEqual([
      'bad_soft: plain unique (code) on a soft-deleted table — use activeUniqueIndex()',
      'PERMANENT_UNIQUE_INDEXES.code: stale entry (no plain unique index of that name on a soft-deleted table)',
    ]);
  });

  it('stale PERMANENT_UNIQUE_INDEXES entries', () => {
    const table = appTable(
      'good_soft',
      { id: uuidPrimaryKey(), code: varchar('code', { length: 10 }).notNull(), ...softDelete() },
      (t) => [activeUniqueIndex('good_soft_code_uq', [t.code], t.deletedAt)],
    );

    // An activeUniqueIndex is not a plain unique, so listing one is stale too.
    expect(
      violations(table, { permanentUniqueIndexes: { gone_uq: 'x', good_soft_code_uq: 'x' } }),
    ).toEqual([
      'PERMANENT_UNIQUE_INDEXES.gone_uq: stale entry (no plain unique index of that name on a soft-deleted table)',
      'PERMANENT_UNIQUE_INDEXES.good_soft_code_uq: stale entry (no plain unique index of that name on a soft-deleted table)',
    ]);
  });

  it('stale APPEND_ONLY_TABLES entries: an unknown table, or one without a sequential id', () => {
    const table = appTable('good_items', { id: uuidPrimaryKey() });

    expect(violations(table, { appendOnlyTables: { gone: 'x', good_items: 'x' } })).toEqual([
      'APPEND_ONLY_TABLES.gone: stale entry (no exported table with a sequential id)',
      'APPEND_ONLY_TABLES.good_items: stale entry (no exported table with a sequential id)',
    ]);
  });

  it('an entry without a reason, in either list', () => {
    const events = appTable('good_events', { id: sequentialPrimaryKey() });
    const codes = appTable(
      'perm_soft',
      { id: uuidPrimaryKey(), code: varchar('code', { length: 10 }).notNull(), ...softDelete() },
      (t) => [uniqueIndex('perm_soft_code_uq').on(t.code)],
    );

    expect(violations(events, { appendOnlyTables: { good_events: ' ' } })).toEqual([
      'APPEND_ONLY_TABLES.good_events: no reason given',
    ]);
    expect(violations(codes, { permanentUniqueIndexes: { perm_soft_code_uq: '' } })).toEqual([
      'PERMANENT_UNIQUE_INDEXES.perm_soft_code_uq: no reason given',
    ]);
  });

  it('a schema that exports no table (the wrong import) never passes', () => {
    expect(schemaViolations({ appTable, note: 'not a table' }, NO_EXCEPTIONS)).toEqual([
      'schema: no table exported, so nothing was checked',
    ]);
  });

  it('accepts an FK covered by an index, a unique column or a composite primary key', () => {
    const viaIndex = appTable(
      'good_details',
      { id: uuidPrimaryKey(), headerId: parentReference('header_id', () => users.id) },
      (t) => [uniqueIndex('good_details_header_uq').on(t.headerId)],
    );
    const viaUniqueColumn = appTable('good_profiles', {
      id: uuidPrimaryKey(),
      userId: parentReference('user_id', () => users.id).unique(),
    });
    const viaPrimaryKey = appTable(
      'good_links',
      {
        userId: parentReference('user_id', () => users.id),
        id: uuidPrimaryKey(),
      },
      (t) => [primaryKey({ columns: [t.userId, t.id] })],
    );

    expect(violations(viaIndex)).toEqual([]);
    expect(violations(viaUniqueColumn)).toEqual([]);
    expect(violations(viaPrimaryKey).filter((v) => v.includes('foreign key'))).toEqual([]);
  });
});
