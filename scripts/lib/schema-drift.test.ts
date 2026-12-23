import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { driftReport, schemaDrift } from './schema-drift';

/** The real drizzle-kit on a small project: its wording and exit codes are what the gate relies on. */
const ROOT = resolve(import.meta.dir, '../..');
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const table = (columns: string): string =>
  `import { integer, pgTable, text } from 'drizzle-orm/pg-core';
export const things = pgTable('things', { id: integer('id').primaryKey(), ${columns} });
export const kinds = [text];
`;

const project = (schema: string): string => {
  const root = mkdtempSync(join(tmpdir(), 'schema-drift-'));
  roots.push(root);
  // A node_modules of its own, so that its .cache is not shared with a db:check running meanwhile.
  mkdirSync(join(root, 'node_modules'));
  for (const name of ['.bin', 'drizzle-kit', 'drizzle-orm']) {
    symlinkSync(join(ROOT, 'node_modules', name), join(root, 'node_modules', name), 'dir');
  }
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/schema.ts'), schema);
  writeFileSync(
    join(root, 'drizzle.config.ts'),
    `export default { schema: './src/schema.ts', out: './drizzle', dialect: 'postgresql' };\n`,
  );
  return root;
};

/** A project whose migrations contain `schema`. */
const migrated = (schema: string): string => {
  const root = project(schema);
  const args = ['x', '--no-install', 'drizzle-kit', 'generate'];
  const generated = Bun.spawnSync(['bun', ...args], { cwd: root, stdin: 'ignore' });
  expect(generated.exitCode).toBe(0);
  return root;
};

const migrationFiles = (root: string): string[] =>
  readdirSync(join(root, 'drizzle'), { recursive: true }).map(String).sort();

// Each test starts drizzle-kit once or twice: about 2 s alone, more than the default limit of 5 s
// when the machine runs other suites too (`bun run acceptance` runs four at once).
setDefaultTimeout(30_000);

describe('schemaDrift', () => {
  it('is in step right after db:generate, and leaves nothing behind', () => {
    const root = migrated(table(`name: text('name')`));
    expect(schemaDrift(root)).toEqual({ status: 'in-step' });
    expect(readdirSync(join(root, 'node_modules/.cache'))).toEqual([]);
  });

  it('reports the SQL of a change without a migration and never writes drizzle/', () => {
    const root = migrated(table(`name: text('name')`));
    const before = migrationFiles(root);
    writeFileSync(join(root, 'src/schema.ts'), table(`name: text('name'), note: text('note')`));
    const drift = schemaDrift(root);
    expect(drift).toEqual({
      status: 'drift',
      sql: expect.stringContaining('ALTER TABLE "things" ADD COLUMN "note" text') as string,
    });
    expect(migrationFiles(root)).toEqual(before);
  });

  it('a project without any migration drifts by its whole schema', () => {
    const root = project(table(`name: text('name')`));
    expect(schemaDrift(root)).toMatchObject({ status: 'drift' });
    expect(existsSync(join(root, 'drizzle'))).toBe(false);
  });

  it('a rename (drizzle-kit would ask) and a broken schema file are not taken for "no changes"', () => {
    const root = migrated(table(`name: text('name')`));
    writeFileSync(join(root, 'src/schema.ts'), table(`title: text('title')`));
    expect(schemaDrift(root).status).toBe('unclear');
    writeFileSync(join(root, 'src/schema.ts'), `throw new Error('broken schema file');\n`);
    expect(schemaDrift(root)).toEqual({
      status: 'unclear',
      output: expect.stringContaining('broken schema file') as string,
    });
  });
});

describe('driftReport', () => {
  it('passes only when in step, and says what to run otherwise', () => {
    expect(driftReport({ status: 'in-step' }).exitCode).toBe(0);
    const drift = driftReport({ status: 'drift', sql: 'ALTER TABLE x' });
    expect(drift.exitCode).toBe(1);
    expect(drift.text).toContain('ALTER TABLE x');
    expect(drift.text).toContain('bun run db:generate');
    const unclear = driftReport({ status: 'unclear', output: 'at columnsResolver' });
    expect(unclear.exitCode).toBe(1);
    expect(unclear.text).toContain('renamed');
    expect(unclear.text).toContain('at columnsResolver');
  });
});
