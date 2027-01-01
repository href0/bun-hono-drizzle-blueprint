import { describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  leaveWorkDir,
  realIo,
  EXIT_ORPHANED,
  EXIT_UNKNOWN_JOB,
  runJobProcess,
  type Job,
  type JobProcessIo,
} from './job-process';

/** A job's process in this one: what it wrote, how it ended, and its stdin to close. */
const fakeProcess = () => {
  const written: string[] = [];
  let flushes = 0;
  let closeStdin = (): void => undefined;
  const exited = Promise.withResolvers<number>();
  const io: JobProcessIo = {
    stdin: new ReadableStream<Uint8Array>({
      start: (controller) => {
        closeStdin = () => {
          controller.close();
        };
      },
    }),
    stdout: {
      write: (line) => {
        const text = typeof line === 'string' ? line : new TextDecoder().decode(line);
        written.push(text);
        return text.length;
      },
      flush: () => {
        flushes += 1;
        return 0;
      },
      end: () => 0,
    },
    // The first exit counts, as in a real process; this one only tells it.
    exit: (code) => {
      exited.resolve(code);
      return undefined as never;
    },
  };
  return {
    io,
    written,
    flushes: () => flushes,
    closeStdin: (): void => {
      closeStdin();
    },
    exited: exited.promise,
  };
};

/** How the process of `jobs` started with `argv` ended. */
const run = (
  jobs: Record<string, Job>,
  argv: string[],
  io: JobProcessIo,
  exited: Promise<number>,
): Promise<number> => {
  void runJobProcess(jobs, argv, io);
  return exited;
};

describe('runJobProcess (D136)', () => {
  it('runs the named job with its arguments, one line of JSON per message, then ends with 0', async () => {
    const process = fakeProcess();
    const jobs: Record<string, Job> = {
      echo: async (args, emit) => {
        for (const arg of args) await emit({ arg });
      },
    };
    expect(await run(jobs, ['echo', 'a', 'b'], process.io, process.exited)).toBe(0);
    expect(process.written).toEqual(['{"arg":"a"}\n', '{"arg":"b"}\n']);
  });

  it('hands a large output to the pipe in pieces', async () => {
    const process = fakeProcess();
    const line = 'x'.repeat(10_000);
    const jobs: Record<string, Job> = {
      many: async (_, emit) => {
        for (let index = 0; index < 20; index += 1) await emit(line);
      },
    };
    expect(await run(jobs, ['many'], process.io, process.exited)).toBe(0);
    // 20 lines of 10 KB: after the 7th and the 14th.
    expect(process.flushes()).toBe(2);
  });

  it('a job that does not exist ends at once, and none is found on the prototype', async () => {
    for (const name of ['echo', 'toString']) {
      const process = fakeProcess();
      expect(await run({}, [name], process.io, process.exited)).toBe(EXIT_UNKNOWN_JOB);
    }
  });

  it('ends when its stdin ends: the server is gone', async () => {
    const process = fakeProcess();
    const jobs: Record<string, Job> = { hang: () => new Promise(() => undefined) };
    const ended = run(jobs, ['hang'], process.io, process.exited);
    process.closeStdin();
    expect(await ended).toBe(EXIT_ORPHANED);
  });

  it('by default talks through the real stdin and stdout of its process', () => {
    const io = realIo();
    expect(io.stdin).toBeInstanceOf(ReadableStream);
    expect(typeof io.stdout.write).toBe('function');
    expect(typeof io.exit).toBe('function');
  });
});

describe('leaveWorkDir()', () => {
  it('removes only an empty folder of the runner: one with files, or of another name, stays', () => {
    const root = mkdtempSync(join(tmpdir(), 'leave-'));
    try {
      const empty = join(root, 'job-empty');
      const written = join(root, 'job-written');
      const other = join(root, 'not-a-job');
      for (const folder of [empty, written, other]) mkdirSync(folder);
      writeFileSync(join(written, 'part'), 'x');

      for (const folder of [empty, written, other, join(root, 'job-gone')]) leaveWorkDir(folder);
      expect(existsSync(empty)).toBe(false);
      expect(existsSync(written)).toBe(true);
      expect(existsSync(other)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
