// files:start
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// files:end
import { RENAMED_ENV_VARS } from '../../src/config/parse-env';

/**
 * Preloaded before every test file (`bunfig.toml` → `[test] preload`). Bun loads the developer's
 * local env file into `bun test` too, so without this the unit and e2e suites would reach the real
 * development database and Redis. Every service address is forced to a closed local port: a
 * connection attempt fails in milliseconds and nothing outside the process is ever touched.
 *
 * Integration tests against real services run only through `bun run test:int`,
 * whose preload (test/integration/setup.ts) points them at a disposable database afterwards.
 */
export const HERMETIC_ENV = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'fatal',
  TZ: 'UTC',
  DATABASE_URL: 'postgresql://hermetic:hermetic@127.0.0.1:1/hermetic_test',
  REDIS_HOST: '127.0.0.1',
  REDIS_PORT: '1',
  REDIS_PASSWORD: '',
  // files:start
  // Never the developer's storage: a folder outside the project, and of this run alone. The tests
  // that store something remove it, while another run on the machine may still be busy.
  FILES_STORAGE: 'disk',
  FILES_DISK_PATH: join(tmpdir(), `hermetic-file-storage-${String(process.pid)}`),
  // files:end
  // partner:start
  // Tests never use the developer's real partner keyring (it encrypts real partner secrets).
  PARTNER_SECRET_KEYS: `test:${'0'.repeat(64)}`,
  PARTNER_SECRET_ACTIVE_KEY_ID: 'test',
  // partner:end
  // The example webhook vendor is enabled in tests with a test-only secret, never a real one.
  DEMO_PAY_WEBHOOK_SECRET: 'test-only-demo-pay-webhook-secret',
} as const;

Object.assign(process.env, HERMETIC_ENV);

// A stale renamed/removed variable in the local env file must not break `bun test` — the startup
// guard (assertNoRenamedVariables) is for running the app, and is unit-tested on its own.
for (const name of Object.keys(RENAMED_ENV_VARS)) {
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- removing stale variables by name is the point
  delete process.env[name];
}
