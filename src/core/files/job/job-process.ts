import { rmdirSync } from 'node:fs';
import { basename } from 'node:path';

/** Sends one message to the server: a line of JSON on the job's stdout. */
export type JobEmit = (message: unknown) => Promise<void>;

/**
 * A job as it runs in its own process (D136): it gets its arguments and sends messages, and
 * nothing else. No environment variable reaches it, so no secret, and it opens no database.
 * Whatever it refuses to do is a message too; a job that throws ends as a crash.
 */
export type Job = (args: readonly string[], emit: JobEmit) => Promise<void>;

/** The name of the working folder `JobRunner` makes for each job starts with it. */
export const JOB_FOLDER_PREFIX = 'job-';

/** The server went away: nobody waits for the result. */
export const EXIT_ORPHANED = 3;
/** Started with a job that does not exist. */
export const EXIT_UNKNOWN_JOB = 4;

/** Written to the pipe a piece at a time, so a job that writes much waits for the server. */
const FLUSH_BYTES = 64 * 1024;

/** What a job's process talks through; the real ones by default, others in tests. */
export interface JobProcessIo {
  stdin: ReadableStream<Uint8Array>;
  stdout: Pick<Bun.FileSink, 'write' | 'flush' | 'end'>;
  exit: (code: number) => never;
  /** Removes the empty folder the runner made for the job, when the runner cannot any more. */
  leaveWorkDir?: () => void;
}

/**
 * Removes the working folder of a job whose server is gone. Only the empty folder the runner made
 * (`job-…`): what a job wrote there is not deleted blindly, and any other folder stays.
 */
export const leaveWorkDir = (folder: string): void => {
  if (!basename(folder).startsWith(JOB_FOLDER_PREFIX)) return;
  try {
    rmdirSync(folder);
  } catch {
    // Not empty, or not ours to remove: it stays.
  }
};

export const realIo = (): JobProcessIo => ({
  stdin: Bun.stdin.stream(),
  stdout: Bun.stdout.writer(),
  exit: (code) => process.exit(code),
  leaveWorkDir: (): void => {
    leaveWorkDir(process.cwd());
  },
});

/**
 * The server holds the stdin of a job open for as long as it lives and never writes to it: its end
 * means the server is gone (killed too, when it had no time to stop the job), so no job outlives it.
 */
const exitWithTheServer = async ({ stdin, exit, leaveWorkDir }: JobProcessIo): Promise<void> => {
  const reader = stdin.getReader();
  while (!(await reader.read()).done) {
    // Nothing is ever written; only the end counts.
  }
  leaveWorkDir?.();
  exit(EXIT_ORPHANED);
};

/**
 * The body of a job's own process (D136): runs the job named by the first argument with the
 * others, prints its messages to stdout, one line of JSON each, and ends with 0. Anything else is
 * a crash to the runner.
 */
export const runJobProcess = async (
  jobs: Readonly<Record<string, Job>>,
  [name, ...args]: readonly string[],
  io: JobProcessIo = realIo(),
): Promise<never> => {
  void exitWithTheServer(io);
  if (!Object.hasOwn(jobs, name)) return io.exit(EXIT_UNKNOWN_JOB);

  let pending = 0;
  const emit: JobEmit = async (message) => {
    const line = `${JSON.stringify(message)}\n`;
    await io.stdout.write(line);
    pending += line.length;
    if (pending >= FLUSH_BYTES) {
      pending = 0;
      await io.stdout.flush();
    }
  };

  await jobs[name](args, emit);
  await io.stdout.end();
  return io.exit(0);
};
