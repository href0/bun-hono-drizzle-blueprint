/**
 * `bun run db:migrate`: applies the migrations of `drizzle/` to DATABASE_URL, then syncs the
 * permission registry (`src/permissions.ts`) like `bun run db:sync-permissions`.
 *
 *   bun run env dev db:migrate
 *
 * Never asks. One script for both halves, so that `--help` reaches the first one too: with
 * `a && b`, `bun run` hands the arguments to `b` only, after `a` has done its work.
 */
import { readCli } from './lib/cli-args';
import { usageOf } from './lib/commands';
import { runMigrations } from './lib/migrate';
import { runPermissionSync } from './lib/sync-permissions';

readCli(process.argv.slice(2), usageOf('migrate.ts'), {});

if (!(await runMigrations()) || !(await runPermissionSync())) process.exitCode = 1;
