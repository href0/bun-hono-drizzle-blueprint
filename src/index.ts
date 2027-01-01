import type { Server } from 'bun';
import migrationJournal from '../drizzle/meta/_journal.json';
import { createApp } from './app';
import { appConfig, redisConfig } from './config';
// files:start
import { jobRunner, reportFileStorage } from './core/files';
// files:end
import { createGracefulShutdown } from './core/lifecycle/graceful-shutdown';
import { logger, safeErrorMessage } from './core/logger';
import { sqlClient } from './database/connection';
import {
  findMigrationGaps,
  migrationGapsMessage,
  migrationsUnreadableMessage,
} from './database/migration-gaps';
import {
  findUnsyncedPermissions,
  unsyncedPermissionsMessage,
} from './database/rbac/permission-sync';
import { PERMISSION_REGISTRY } from './permissions';
import { closeRedisClient, redisClient } from './core/cache/redis.client';

/**
 * For queries of requests that were cut. With the default SHUTDOWN_TIMEOUT_SECONDS (5) a shutdown
 * takes at most 8 s, below the 10 s Docker waits before it kills the container.
 */
const DATABASE_CLOSE_TIMEOUT_SECONDS = 3;

export async function bootstrap(): Promise<Server<unknown>> {
  // `app` and `env` are on every line already (logger base).
  logger.info('Starting bootstrap pre-flight verification...');

  // 1. Verify PostgreSQL Database Connection
  try {
    logger.info('Verifying PostgreSQL database connection...');
    await sqlClient`SELECT 1;`;
    logger.info('PostgreSQL database connection established successfully');
  } catch (err: unknown) {
    logger.fatal(
      { err: safeErrorMessage(err) },
      'FATAL: PostgreSQL database connection failed during startup. Server startup aborted.',
    );
    process.exit(1);
  }

  // 1b. The database has run every migration of this code (D116): never serve on missing columns
  try {
    const gaps = await findMigrationGaps(migrationJournal);
    const refusal = migrationGapsMessage(gaps);
    if (refusal !== undefined) {
      logger.fatal({ migrations: gaps }, refusal);
      process.exit(1);
    }
  } catch (err: unknown) {
    logger.fatal({ err: safeErrorMessage(err) }, migrationsUnreadableMessage(err));
    process.exit(1);
  }

  // 1c. Every permission the code checks is in the database (D49): synced by `bun run db:migrate`
  try {
    const unsynced = await findUnsyncedPermissions(PERMISSION_REGISTRY);
    if (unsynced.length > 0) {
      logger.fatal({ permissions: unsynced }, unsyncedPermissionsMessage(unsynced));
      process.exit(1);
    }
  } catch (err: unknown) {
    logger.fatal(
      { err: safeErrorMessage(err) },
      'FATAL: The permissions in the database could not be read. Server startup aborted.',
    );
    process.exit(1);
  }

  // 2. Verify Redis Connection (Fail-Open Resilience)
  try {
    logger.info('Verifying Redis connection...');
    if (redisClient.status !== 'ready' && redisClient.status !== 'connecting') {
      await redisClient.connect();
    }
    await redisClient.ping();
    logger.info('Redis connection established successfully');
  } catch (err: unknown) {
    logger.warn(
      { err: safeErrorMessage(err), host: redisConfig.REDIS_HOST, port: redisConfig.REDIS_PORT },
      'WARNING: Redis connection unavailable on startup. Operating in degraded fail-open mode.',
    );
  }

  // files:start
  // 2b. Where files are kept (fail-open, and not waited for: a silent storage delays no start)
  void reportFileStorage();
  // files:end

  // 3. Start Hono HTTP Server
  const app = createApp();

  const shutdown = createGracefulShutdown({
    timeoutMs: appConfig.SHUTDOWN_TIMEOUT_SECONDS * 1000,
    closeResources: () =>
      Promise.all([
        sqlClient.end({ timeout: DATABASE_CLOSE_TIMEOUT_SECONDS }),
        closeRedisClient(redisClient),
        // files:start
        // Heavy jobs of requests that were cut: none outlives the server (D85, D136).
        jobRunner.stopAll(),
        // files:end
      ]),
    exit: (code) => process.exit(code),
  });

  const server = Bun.serve({
    port: appConfig.PORT,
    fetch: shutdown.wrap(app.fetch),
  });

  logger.info(
    {
      port: appConfig.PORT,
      basePath: appConfig.API_BASE_PATH,
      health: `${server.url.origin}${appConfig.API_BASE_PATH}/health`,
      docs: appConfig.API_DOCS_ENABLED
        ? `${server.url.origin}${appConfig.API_BASE_PATH}/docs`
        : 'disabled',
    },
    `${appConfig.APP_NAME} server started successfully on port ${appConfig.PORT}`,
  );

  // 4. Graceful Shutdown Hooks (D85)
  process.on('SIGINT', () => {
    void shutdown.onSignal(server, 'SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown.onSignal(server, 'SIGTERM');
  });

  return server;
}

if (import.meta.main) {
  void bootstrap();
}
