import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { safeErrorReport } from './safe-error';

const SCRIPTS = resolve(import.meta.dir, '..');

describe('safeErrorReport (D86)', () => {
  it('prints the SQL, the cause and the frames of a failed query, never its values', () => {
    const report = safeErrorReport(
      new DrizzleQueryError(
        'insert into "users" values ($1, $2)',
        ['ada@example.com', 'a-password-hash'],
        new Error('connection lost'),
      ),
    );
    expect(report).toContain('insert into "users" values ($1, $2)');
    expect(report).toContain('connection lost');
    expect(report).toContain('safe-error.test.ts');
    expect(report).not.toContain('ada@example.com');
    expect(report).not.toContain('a-password-hash');
  });

  it('keeps any other error as it is', () => {
    expect(safeErrorReport(new TypeError('a bug'))).toContain('TypeError: a bug');
    expect(safeErrorReport('text')).toBe('text');
  });
});

describe('scripts that open the database', () => {
  const files = readdirSync(SCRIPTS)
    .filter((file) => file.endsWith('.ts'))
    .filter((file) =>
      readFileSync(join(SCRIPTS, file), 'utf8').includes("'../src/database/connection'"),
    );

  it('finds them', () => {
    expect(files).toContain('seed-admin.ts');
  });

  it.each(files)('%s prints unexpected errors through safeErrorReport', (file) => {
    const source = readFileSync(join(SCRIPTS, file), 'utf8');
    const afterConnection = source.slice(source.indexOf("'../src/database/connection'"));
    expect(afterConnection).toContain('safeErrorReport(error)');
    expect(afterConnection).not.toContain('throw error');
  });
});
