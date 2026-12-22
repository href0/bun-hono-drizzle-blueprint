/**
 * Does `drizzle/` contain a migration for everything the schema files say (D89)? `drizzle-kit
 * generate` answers it offline, so it runs on a copy of the migrations: the real folder is never
 * written.
 *
 * It exits with 0 even when it failed — a schema file that throws, or a question it cannot ask
 * without a terminal (a renamed column) — so the exit code and a missing file prove nothing. Only
 * its own statement that nothing changed counts as "in step"; anything else is reported.
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

export type SchemaDrift =
  | { status: 'in-step' }
  /** The SQL of the migration that is missing. */
  | { status: 'drift'; sql: string }
  /** drizzle-kit gave no answer: a renamed column or table, or a schema file that does not load. */
  | { status: 'unclear'; output: string };

const MIGRATIONS = 'drizzle';
const IN_STEP = 'No schema changes';

const migrationsIn = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith('.sql')) : [];

/** Compares the schema of `drizzle.config.ts` in `rootDir` with the migrations next to it. */
export const schemaDrift = (rootDir: string): SchemaDrift => {
  // Inside the project: drizzle-kit reads `out` relative to it, on every system.
  const cache = join('node_modules', '.cache');
  mkdirSync(resolve(rootDir, cache), { recursive: true });
  const work = mkdtempSync(join(resolve(rootDir, cache), 'schema-drift-'));
  try {
    const copy = join(work, MIGRATIONS);
    const existing = resolve(rootDir, MIGRATIONS);
    if (existsSync(existing)) cpSync(existing, copy, { recursive: true });
    const out = `./${copy.slice(resolve(rootDir).length + 1).replaceAll('\\', '/')}`;
    const config = join(work, 'drizzle.config.ts');
    const original = JSON.stringify(resolve(rootDir, 'drizzle.config.ts'));
    writeFileSync(
      config,
      `import config from ${original};\nexport default { ...config, out: ${JSON.stringify(out)} };\n`,
    );

    // Built apart from the call: knip reads the arguments of a spawn written in place as binaries.
    const args = ['x', '--no-install', 'drizzle-kit', 'generate', `--config=${config}`];
    const result = spawnSync('bun', args, {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf-8',
    });
    const before = new Set(migrationsIn(existing));
    const added = migrationsIn(copy).filter((file) => !before.has(file));
    if (added.length > 0) {
      const sql = added.map((file) => readFileSync(join(copy, file), 'utf-8').trim()).join('\n');
      return { status: 'drift', sql };
    }
    const output = `${result.stdout}${result.stderr}`.trim();
    return output.includes(IN_STEP) ? { status: 'in-step' } : { status: 'unclear', output };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

/** What `bun run db:check` prints for a result, and its exit code. */
export const driftReport = (drift: SchemaDrift): { exitCode: 0 | 1; text: string } => {
  switch (drift.status) {
    case 'in-step':
      return { exitCode: 0, text: '[db:check] Every schema change has its migration in drizzle/.' };
    case 'drift':
      return {
        exitCode: 1,
        text: `[db:check] The schema has changes without a migration:\n\n${drift.sql}\n\nRun bun run db:generate, review the SQL and commit it with the schema.`,
      };
    case 'unclear':
      return {
        exitCode: 1,
        text: `[db:check] drizzle-kit could not compare the schema with drizzle/. Either a column or table was renamed (it asks which one: run bun run db:generate in a terminal and answer) or a schema file does not load:\n\n${drift.output}`,
      };
  }
};
