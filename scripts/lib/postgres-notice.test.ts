import { describe, expect, it } from 'bun:test';
import type postgres from 'postgres';
import { noticeLine } from './postgres-notice';

const notice = (fields: Partial<postgres.Notice>): postgres.Notice => fields as postgres.Notice;

describe('noticeLine', () => {
  it('prints what a migration says: the text of RAISE EXCEPTION is withheld (D86)', () => {
    expect(noticeLine(notice({ severity: 'WARNING', code: '01000', message: '2 rows left' }))).toBe(
      'PostgreSQL WARNING: 2 rows left',
    );
  });

  it('drops "already exists, skipping", which every run causes', () => {
    for (const code of ['42P06', '42P07']) {
      expect(noticeLine(notice({ severity: 'NOTICE', code, message: 'x' }))).toBeUndefined();
    }
  });
});
