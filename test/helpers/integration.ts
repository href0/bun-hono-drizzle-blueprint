/**
 * Helpers of the integration suite (test/integration/*.int.ts, `bun run test:int`).
 */
import migrationJournal from '../../drizzle/meta/_journal.json';
import { runWithRequestContext, type Actor } from '../../src/core/context/request-context';
import { sqlClient } from '../../src/database/connection';

/** A user actor for audit columns and record_changes, like an authenticated request has. */
export const INTEGRATION_ACTOR: Actor = 'user:0192f1d0-0000-7000-8000-00000000beef';
export const INTEGRATION_REQUEST_ID = 'int-test-request';

/** Runs `fn` as a request of INTEGRATION_ACTOR, like a controller would. */
export const asActor = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithRequestContext(
    {
      requestId: INTEGRATION_REQUEST_ID,
      locale: 'en',
      clientIp: '127.0.0.1',
      actor: INTEGRATION_ACTOR,
    },
    fn,
  );

/**
 * The error a promise rejects with (or `undefined` when it resolves). Use it instead of
 * `expect(promise).rejects` / `.resolves`: before Bun 1.5 those blocked until the promise settled,
 * which can stall real socket I/O — a transaction then stays `idle in transaction` and the test
 * times out (found while building the integration suite). Await first, assert after.
 */
export const rejectionOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

/** A value unique to this run (rows stay in the run's database until it is dropped). */
export const unique = (label: string): string => `${label}-${Bun.randomUUIDv7().slice(-12)}`;

/** Below the 20 s of a test, so that a process that should have ended never outlives the run. */
const PROCESS_TIMEOUT_MS = 15_000;

/** Runs a command of the project with the environment of this run (plus `env`) to its end. */
export const runProcess = async (command: string[], env: Record<string, string> = {}) => {
  const child = Bun.spawn(command, {
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: PROCESS_TIMEOUT_MS,
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
};

/** Notes every migration of the code as applied again, and nothing else: after a test changed it. */
export const resetMigrationTable = async (): Promise<void> => {
  const rows = migrationJournal.entries.map(({ tag, when }) => ({ hash: tag, created_at: when }));
  await sqlClient.begin(async (tx) => {
    await tx`delete from drizzle.__drizzle_migrations`;
    await tx`insert into drizzle.__drizzle_migrations ${tx(rows)}`;
  });
};
