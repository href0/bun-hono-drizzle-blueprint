/**
 * Jobs that do what a real one must never do, for the tests of `JobRunner` (D136). Run as a job's
 * process: `new JobRunner(limits, MISBEHAVING_JOBS_ENTRY)`. Run with `--as-server <marker>`, it
 * is a server of its own that starts one job that never ends and prints the job's pid, to be killed
 * by a test.
 */
import { runJobProcess } from '../../src/core/files/job/job-process';
import type { Job } from '../../src/core/files/job/job-process';

export const MISBEHAVING_JOBS_ENTRY = import.meta.path;

const MB = 1024 * 1024;

const forever = (): Promise<never> =>
  new Promise(() => {
    setInterval(() => undefined, 1000);
  });

export const MISBEHAVING_JOBS = {
  /** What it was given, then what it got from the environment. */
  echo: async (args, emit) => {
    for (const arg of args) await emit({ arg });
    await emit({ environment: Object.keys(process.env) });
  },
  /** Many lines, as a job that works: the runner reads them in order. */
  count: async ([to], emit) => {
    for (let index = 0; index < Number(to); index += 1) await emit(index);
  },
  /** Tells its pid, and never ends. */
  hang: async (_, emit) => {
    await emit({ pid: process.pid });
    await forever();
  },
  /** Takes 16 MB more every 50 ms, and keeps it. */
  grow: async () => {
    const held: Uint8Array[] = [];
    for (;;) {
      held.push(new Uint8Array(16 * MB).fill(1));
      await Bun.sleep(50);
    }
  },
  /** Writes without end, in lines of 64 KB. */
  flood: async (_, emit) => {
    const line = 'x'.repeat(64 * 1024);
    for (;;) await emit(line);
  },
  /** Throws, after a word on stderr. */
  throw: () => {
    console.error('the job broke: a detail for the log');
    return Promise.reject(new Error('broken on purpose'));
  },
  /** Prints something that is not a line of JSON. */
  garbage: async () => {
    process.stdout.write('not json\n');
    await forever();
  },
} as const satisfies Record<string, Job>;

export type MisbehavingJob = keyof typeof MISBEHAVING_JOBS;

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  if (args[0] === '--as-server') {
    // Only here: the configuration it reads is not there in a job's process.
    const { JobRunner } = await import('../../src/core/files/job/job-runner');
    const runner = new JobRunner<MisbehavingJob>(
      { concurrency: 1, queueLength: 0, timeoutMs: 60_000, maxMemoryBytes: 512 * MB },
      MISBEHAVING_JOBS_ENTRY,
    );
    void runner.run({
      job: 'hang',
      args: [],
      maxOutputBytes: 1024,
      // Which process the job is, for the test that kills this one.
      onMessage: (message) => {
        console.log(JSON.stringify(message));
      },
    });
    await forever();
  } else {
    await runJobProcess(MISBEHAVING_JOBS, args);
  }
}
