/**
 * Deletes the uploads that no record took within N hours, with their contents. Schedule it daily:
 *
 *   bun run files:purge               # uploads older than 24 hours
 *   bun run files:purge --hours 72
 *
 * In a terminal it shows how many files would go and asks first (default No); without one (cron, a
 * CI job) it deletes without asking. With FILES_STORAGE=disk it must see the folder of the server.
 */
import { exitWithUsage, readCli } from './lib/cli-args';
import { usageOf } from './lib/commands';
import { purgeAfterConfirmation } from './lib/confirmations';
import { CancelledError, terminalPrompter } from './lib/prompter';
import { safeErrorReport } from './lib/safe-error';

const usage = usageOf('purge-files.ts');
const cli = readCli(process.argv.slice(2), usage, { values: ['--hours'] });
const text = cli.values.get('--hours');
const given = text === undefined ? undefined : Number(text);
if (given !== undefined && (!Number.isInteger(given) || given < 1)) {
  exitWithUsage(`--hours must be a whole number ≥ 1, got ${String(text)}`, usage);
}

const { sqlClient } = await import('../src/database/connection');
const { fileStorage } = await import('../src/core/files');
const purge = await import('../src/database/files/purge-files');
const hours = given ?? purge.DEFAULT_UNUSED_HOURS;
const what = (count: number | 'no'): string =>
  `${String(count)} file(s) uploaded more than ${String(hours)} hour(s) ago that no record uses`;
try {
  if (fileStorage.kind === 'none') throw new Error('FILES_STORAGE is not set: there are no files');
  await fileStorage.checkInUse();
  if (process.stdin.isTTY && process.stdout.isTTY) {
    terminalPrompter.intro('bun run files:purge');
    await purgeAfterConfirmation(
      terminalPrompter,
      hours,
      {
        count: (limit) => purge.countUnusedFiles(limit),
        purge: (limit) => purge.purgeUnusedFiles(fileStorage, limit),
      },
      what,
    );
  } else {
    console.log(`Deleted ${what(await purge.purgeUnusedFiles(fileStorage, hours))}`);
  }
} catch (error) {
  console.error(error instanceof CancelledError ? error.message : safeErrorReport(error));
  process.exitCode = 1;
} finally {
  await sqlClient.end();
}
