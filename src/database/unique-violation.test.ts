import { describe, expect, it } from 'bun:test';
import { hasSqlState, isUniqueViolation } from './unique-violation';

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

  it('rejects other errors and non-objects', () => {
    expect(isUniqueViolation({ code: '23503' })).toBe(false);
    expect(isUniqueViolation(new Error('x'))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation('23505')).toBe(false);
  });
});
