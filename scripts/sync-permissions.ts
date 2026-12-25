/**
 * Syncs the permission registry (`src/permissions.ts`) into the database of the env file and makes
 * sure the system roles exist (D48, D67). `bun run db:migrate` does the same after the
 * migrations; alone:
 *
 *   bun run env dev db:sync-permissions
 *
 * Never asks: it only adds, relabels, retires and restores API permissions (menu permissions are
 * never touched) and is idempotent. The database is imported only after the command line is read,
 * so `--help` touches nothing.
 */
import { readCli } from './lib/cli-args';
import { usageOf } from './lib/commands';
import { runPermissionSync } from './lib/sync-permissions';

readCli(process.argv.slice(2), usageOf('sync-permissions.ts'), {});

if (!(await runPermissionSync())) process.exitCode = 1;
