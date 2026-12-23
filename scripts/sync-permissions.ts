/**
 * Syncs the permission registry (`src/permissions.ts`) into the database of the env file and makes
 * sure the system roles exist (D48, D67). `bun run db:migrate` runs it after the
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
import { safeErrorReport } from './lib/safe-error';

readCli(process.argv.slice(2), usageOf('sync-permissions.ts'), {});

// The project's barrel first: the registry below loads its groups too, and one report names the
// errors of both (D88, D102). `src/database` alone would stop at those of the platform.
await import('../src/config');
const { sqlClient } = await import('../src/database/connection');
const sync = await import('../src/database/rbac/permission-sync');
const { PERMISSION_REGISTRY } = await import('../src/permissions');
try {
  console.log(sync.syncSummary(await sync.syncPermissions(PERMISSION_REGISTRY)));
} catch (error) {
  console.error(
    error instanceof sync.PermissionRegistryError ? error.message : safeErrorReport(error),
  );
  process.exitCode = 1;
} finally {
  await sqlClient.end();
}
