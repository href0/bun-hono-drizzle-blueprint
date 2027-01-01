import type { Temporal } from 'temporal-polyfill';
import { ServiceUnavailableError } from '../../core/errors';
import { logger } from '../../core/logger';
import { nowInstant } from '../../utils/datetime.util';
import { UnusedFilesRepository } from './unused-files.repository';

/** A form that was left open over lunch still works; one from yesterday is uploaded again. */
export const DEFAULT_UNUSED_HOURS = 24;

const BATCH = 100;

/**
 * A storage that is down refuses every file: no use in asking it thousands of times. Only its 503
 * counts: a file that fails for its own reason (a table that points to it without `attach()`) fails
 * again in every run, and would otherwise stop each run at the same oldest files.
 */
const MAX_FAILURES_IN_A_ROW = 3;

/** The part of the application's `fileStorage` this needs. */
interface ContentStore {
  delete: (storageKey: string) => Promise<void>;
}

export interface PurgeOptions {
  repository?: UnusedFilesRepository;
  now?: Temporal.Instant;
}

const cutoff = (hours: number, now: Temporal.Instant): Temporal.Instant => {
  if (!Number.isInteger(hours) || hours < 1) {
    throw new RangeError(`hours must be a whole number ≥ 1, got ${String(hours)}`);
  }
  return now.subtract({ hours });
};

/** How many files `purgeUnusedFiles()` would delete now. */
export const countUnusedFiles = async (
  hours: number = DEFAULT_UNUSED_HOURS,
  { repository = new UnusedFilesRepository(), now = nowInstant() }: PurgeOptions = {},
): Promise<number> => repository.count(cutoff(hours, now));

/**
 * Deletes the uploads that no record took within `hours`, rows and contents (D139): a person who
 * closed the form leaves one behind each time, and so does an upload that broke off (D140). A file that a record uses stays, also when that
 * record is deleted, because it can be restored. Safe beside running uploads, and to run twice.
 * Returns the count; a file that cannot be deleted exists for nobody any more, is left for the next
 * run and makes this one fail at its end.
 */
export const purgeUnusedFiles = async (
  storage: ContentStore,
  hours: number = DEFAULT_UNUSED_HOURS,
  { repository = new UnusedFilesRepository(), now = nowInstant() }: PurgeOptions = {},
): Promise<number> => {
  const before = cutoff(hours, now);
  const failures: unknown[] = [];
  let [deleted, inARow] = [0, 0];
  let after: string | undefined;
  for (;;) {
    const ids = await repository.findIds(before, BATCH, after);
    for (const id of ids) {
      try {
        if (await repository.remove(id, before, (key) => storage.delete(key))) deleted += 1;
        inARow = 0;
      } catch (err: unknown) {
        failures.push(err);
        // Neither counted nor a reset: the storage was not asked.
        if (!(err instanceof ServiceUnavailableError)) {
          logger.warn(
            { err, fileId: id },
            'Unused file could not be deleted; left for the next run',
          );
          continue;
        }
        inARow += 1;
        if (inARow === MAX_FAILURES_IN_A_ROW) break;
      }
    }
    after = ids.at(-1);
    if (ids.length < BATCH || inARow === MAX_FAILURES_IN_A_ROW) break;
  }
  if (failures.length > 0) {
    throw new Error(
      `Deleted ${String(deleted)} unused file(s), but ${String(failures.length)} could not be deleted; the next run tries them again`,
      { cause: failures[0] },
    );
  }
  return deleted;
};
