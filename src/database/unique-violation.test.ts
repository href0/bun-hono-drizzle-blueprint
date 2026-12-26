import { describe, expect, it } from 'bun:test';
import { integer, unique, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { appTable } from './schema/schemas';
import { hasSqlState, isUniqueViolation, uniqueIndexNames } from './unique-violation';
import { testInvoices, testOrders } from '../../test/helpers/repository-fixtures';

describe('hasSqlState', () => {
  it('matches the state of the error or of the one it wraps, and only that state', () => {
    expect(hasSqlState({ code: '42P01' }, '42P01')).toBe(true);
    expect(hasSqlState(new Error('wrapped', { cause: { code: '42P01' } }), '42P01')).toBe(true);
    expect(hasSqlState({ code: '42501' }, '42P01')).toBe(false);
    expect(hasSqlState(undefined, '42P01')).toBe(false);
  });
});

describe('isUniqueViolation', () => {
  it('recognizes SQLSTATE 23505 on the error or its cause', () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isUniqueViolation(new Error('wrapped', { cause: { code: '23505' } }))).toBe(true);
  });

  it('with an index: only a violation of that one, its name cut off like PostgreSQL does', () => {
    const violation = { code: '23505', constraint_name: 'users_email_unique' };
    for (const error of [violation, new Error('wrapped', { cause: violation })]) {
      expect(isUniqueViolation(error, 'users_email_unique')).toBe(true);
      expect(isUniqueViolation(error, 'users_phone_unique')).toBe(false);
    }
    expect(isUniqueViolation({ ...violation, code: '23514' }, 'users_email_unique')).toBe(false);
    expect(isUniqueViolation({ code: '23505' }, 'users_email_unique')).toBe(false);

    const long = 'x'.repeat(70);
    expect(isUniqueViolation({ code: '23505', constraint_name: 'x'.repeat(63) }, long)).toBe(true);
  });

  it('rejects other errors and non-objects', () => {
    expect(isUniqueViolation({ code: '23503' })).toBe(false);
    expect(isUniqueViolation(new Error('x'))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation('23505')).toBe(false);
  });
});

describe('uniqueIndexNames', () => {
  it('names every unique index and constraint, and no other index', () => {
    expect(uniqueIndexNames(testInvoices)).toEqual([
      'test_invoices_owner_number_unique',
      'test_invoices_reference_unique',
    ]);
    expect(uniqueIndexNames(testOrders)).toEqual([]);

    const codes = appTable(
      'test_codes',
      {
        id: integer('id').primaryKey(),
        code: varchar('code', { length: 5 }).unique(),
        a: integer('a'),
        b: integer('b'),
      },
      (table) => [
        uniqueIndex('test_codes_a_idx').on(table.a),
        unique('test_codes_pair').on(table.a, table.b),
      ],
    );
    expect(uniqueIndexNames(codes)).toEqual([
      'test_codes_a_idx',
      'test_codes_pair',
      'test_codes_code_unique',
    ]);
  });
});
