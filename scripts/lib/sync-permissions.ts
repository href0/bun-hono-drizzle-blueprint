import { safeErrorReport } from './safe-error';

/**
 * Syncs the permission registry into DATABASE_URL and prints the result; false when it failed.
 * `db:sync-permissions` alone, `db:migrate` after the migrations. The modules that open the
 * database are imported only here, after the command line was read.
 */
export const runPermissionSync = async (): Promise<boolean> => {
  // The project's barrel first: the registry below loads its groups too, and one report names the
  // errors of both (D88, D102). `src/database` alone would stop at those of the platform.
  await import('../../src/config');
  const { sqlClient } = await import('../../src/database/connection');
  const sync = await import('../../src/database/rbac/permission-sync');
  const { PERMISSION_REGISTRY } = await import('../../src/permissions');
  try {
    console.log(sync.syncSummary(await sync.syncPermissions(PERMISSION_REGISTRY)));
    return true;
  } catch (error) {
    console.error(
      error instanceof sync.PermissionRegistryError ? error.message : safeErrorReport(error),
    );
    return false;
  } finally {
    await sqlClient.end();
  }
};
