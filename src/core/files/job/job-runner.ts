import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Subprocess } from 'bun';
import { jobConfig, type JobConfig } from '../../../config/files';
import { logger } from '../../logger';
import { WorkQueue } from '../work-queue';
import { jobsBusy } from './job-errors';
import { JOB_FOLDER_PREFIX } from './job-process';
import type { JobName } from './jobs';
import { canReadProcessMemory, residentBytesOf } from './process-memory';

/** The file `bun` runs for every job: needs the sources next to the server, as the image has. */
export const JOB_CHILD_ENTRY = fileURLToPath(new URL('./job-child.ts', import.meta.url));

/** How often the memory of a running job is read. A peak between two reads can pass the limit. */
const MEMORY_CHECK_MS = 25;

/** What a crash leaves in the log of its stderr, at most. */
const STDERR_TAIL_BYTES = 4096;

/** By then a few of the jobs in line are done. */
const RETRY_AFTER_SECONDS = 5;

/**
 * Why a job ended without its result: killed above its memory, after its time, for writing more
 * than it may; ended by itself with an error (`crashed`); stopped with the server; or nobody waits
 * for it any more (`abandoned`).
 */
export type JobFailureReason = 'memory' | 'time' | 'output' | 'crashed' | 'stopped' | 'abandoned';

export class JobFailure extends Error {
  constructor(readonly reason: JobFailureReason) {
    super(`The job ended without its result: ${reason}`);
    this.name = 'JobFailure';
  }
}

export type JobLimits = Pick<
  JobConfig,
  'concurrency' | 'queueLength' | 'timeoutMs' | 'maxMemoryBytes'
>;

export interface JobRequest<TName extends string = JobName> {
  job: TName;
  /** Given to the job as they are, e.g. the path of a temporary file it reads. */
  args: readonly string[];
  /** What the job may write in all; above it, it is killed (`output`). */
  maxOutputBytes: number;
  /**
   * What one message may take: a longer line is killed like too much output, before the server
   * parses it (parsing holds the event loop). Default: `maxOutputBytes`.
   */
  maxLineBytes?: number;
  /** Of the request: a client that goes away leaves the line, or ends its job. */
  signal?: AbortSignal;
  /**
   * Each message, in order, as soon as it arrives. A throw ends the job, and `run()` throws it
   * after the process is gone.
   */
  onMessage: (message: unknown) => void;
}

/**
 * The lines of JSON of `stream`, at most `maxBytes` in all and `maxLineBytes` each (counted in
 * characters, which are never more than the bytes); `too-much` once either is passed.
 */
async function* linesOf(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  maxLineBytes: number,
): AsyncGenerator<unknown, 'too-much' | 'done'> {
  const decoder = new TextDecoder();
  let bytes = 0;
  let rest = '';
  for await (const piece of stream) {
    bytes += piece.byteLength;
    if (bytes > maxBytes) return 'too-much';
    const lines = (rest + decoder.decode(piece, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    if (rest.length > maxLineBytes) return 'too-much';
    for (const line of lines) {
      if (line.length > maxLineBytes) return 'too-much';
      yield JSON.parse(line) as unknown;
    }
  }
  rest += decoder.decode();
  if (rest !== '') yield JSON.parse(rest) as unknown;
  return 'done';
}

/** The end of `stream`, read to its end so that the job never waits on a full pipe. */
const tailOf = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
  let tail = new Uint8Array();
  for await (const piece of stream) {
    const joined = new Uint8Array(tail.length + piece.length);
    joined.set(tail);
    joined.set(piece, tail.length);
    tail = joined.slice(-STDERR_TAIL_BYTES);
  }
  return new TextDecoder().decode(tail);
};

/**
 * Runs heavy jobs in processes of their own (D136): one process per job, `limits.concurrency` at
 * once and `limits.queueLength` waiting (a 503 with `Retry-After` beyond). A job gets no
 * environment and no database, and is killed after `timeoutMs`, above `maxMemoryBytes` (read from
 * Linux every 25 ms; on other systems only the other limits hold) or when it writes more than it
 * may. No job outlives its request, the server's shutdown (`stopAll()`), or the server itself.
 */
export class JobRunner<TName extends string = JobName> {
  private readonly queue: WorkQueue;
  /** Every running job, and how to kill it with its reason. */
  private readonly running = new Map<
    Subprocess<'pipe', 'pipe', 'pipe'>,
    (reason: JobFailureReason) => void
  >();
  private warnedNoMemoryLimit = false;
  private stopping = false;

  constructor(
    private readonly limits: JobLimits,
    private readonly entry: string = JOB_CHILD_ENTRY,
    /** Whether this system tells the memory of a process; only Linux does. */
    private readonly canWatchMemory: boolean = canReadProcessMemory(),
  ) {
    this.queue = new WorkQueue({
      atOnce: limits.concurrency,
      waiting: limits.queueLength,
      busy: (): Error => jobsBusy(RETRY_AFTER_SECONDS),
      left: (): Error => new JobFailure('abandoned'),
    });
  }

  /** Runs `request.job` when it is its turn, and resolves once it ended well. */
  run(request: JobRequest<TName>): Promise<void> {
    if (this.stopping) return Promise.reject(new JobFailure('stopped'));
    return this.queue.run(() => this.spawn(request), request.signal);
  }

  /** Kills every running job, for the shutdown of the server (D85); later ones are refused. */
  async stopAll(): Promise<void> {
    this.stopping = true;
    const children = [...this.running];
    for (const [, kill] of children) kill('stopped');
    await Promise.all(children.map(([child]) => child.exited));
  }

  private async spawn({
    job,
    args,
    maxOutputBytes,
    maxLineBytes = maxOutputBytes,
    signal,
    onMessage,
  }: JobRequest<TName>): Promise<void> {
    if (this.stopping) throw new JobFailure('stopped');
    if (signal?.aborted) throw new JobFailure('abandoned');
    this.warnOnceWithoutMemoryLimit();
    if (!existsSync(this.entry)) {
      // A server started from a bundle alone (`bun run build`): the sources are not next to it.
      logger.error({ job, entry: this.entry }, 'The entry of a job is missing: jobs need src/');
      throw new JobFailure('crashed');
    }

    const startedAt = performance.now();
    // Bun reads `bunfig.toml` (its `preload` runs code) and `.env` from the working folder, even
    // with `env: {}`: a folder of its own, empty and closed to other users (0700), plants neither.
    // A server killed meanwhile cannot remove it: the job does then, when its stdin ends.
    // `--no-env-file` is a second guard only: the empty folder already holds no `.env`.
    const workDir = mkdtempSync(join(tmpdir(), JOB_FOLDER_PREFIX));
    let child: Subprocess<'pipe', 'pipe', 'pipe'>;
    try {
      child = Bun.spawn([process.execPath, '--no-env-file', this.entry, job, ...args], {
        env: {},
        cwd: workDir,
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
      });
    } catch (err: unknown) {
      rmSync(workDir, { recursive: true, force: true });
      throw err;
    }

    let killedFor: JobFailureReason | undefined;
    let callerError: Error | undefined;
    let peakBytes = 0;
    const kill = (reason: JobFailureReason): void => {
      if (killedFor !== undefined || child.exitCode !== null) return;
      killedFor = reason;
      child.kill('SIGKILL');
    };
    this.running.set(child, kill);
    const timer = setTimeout((): void => {
      kill('time');
    }, this.limits.timeoutMs);
    const memoryWatch = this.canWatchMemory
      ? setInterval((): void => {
          const bytes = residentBytesOf(child.pid) ?? 0;
          peakBytes = Math.max(peakBytes, bytes);
          if (bytes > this.limits.maxMemoryBytes) kill('memory');
        }, MEMORY_CHECK_MS)
      : undefined;
    const abandon = (): void => {
      kill('abandoned');
    };
    signal?.addEventListener('abort', abandon, { once: true });

    const readMessages = async (): Promise<void> => {
      try {
        const lines = linesOf(child.stdout, maxOutputBytes, maxLineBytes);
        for (;;) {
          const next = await lines.next();
          if (next.done) {
            if (next.value === 'too-much') kill('output');
            return;
          }
          onMessage(next.value);
        }
      } catch (err: unknown) {
        if (err instanceof SyntaxError) kill('crashed');
        else {
          callerError = err instanceof Error ? err : new Error(String(err));
          kill('abandoned');
        }
      }
    };

    try {
      const [, stderr, exitCode] = await Promise.all([
        readMessages(),
        tailOf(child.stderr),
        child.exited,
      ]);
      const details = {
        job,
        ms: Math.round(performance.now() - startedAt),
        peakMemoryMb: Math.round(peakBytes / 1024 / 1024),
      };
      if (callerError !== undefined) throw callerError;
      if (killedFor === 'abandoned' || killedFor === 'stopped') {
        logger.info({ ...details, reason: killedFor }, 'Job ended before its result was wanted');
        throw new JobFailure(killedFor);
      }
      if (killedFor === 'crashed') {
        logger.error({ ...details, stderr }, 'Job wrote something other than a line of JSON');
        throw new JobFailure('crashed');
      }
      if (killedFor !== undefined) {
        logger.warn({ ...details, reason: killedFor }, 'Job killed at its limit');
        throw new JobFailure(killedFor);
      }
      if (exitCode !== 0) {
        logger.error(
          { ...details, exitCode, signal: child.signalCode, stderr },
          'Job ended with an error',
        );
        throw new JobFailure('crashed');
      }
    } finally {
      clearTimeout(timer);
      clearInterval(memoryWatch);
      signal?.removeEventListener('abort', abandon);
      this.running.delete(child);
      void child.stdin.end();
      try {
        rmSync(workDir, { recursive: true, force: true });
      } catch (err: unknown) {
        // What the job left there must not replace how it ended.
        logger.warn({ job, workDir, err }, 'The folder of a job could not be removed');
      }
    }
  }

  private warnOnceWithoutMemoryLimit(): void {
    if (this.canWatchMemory || this.warnedNoMemoryLimit) return;
    this.warnedNoMemoryLimit = true;
    logger.warn(
      { maxMemoryMb: Math.round(this.limits.maxMemoryBytes / 1024 / 1024) },
      'Jobs run without a memory limit: this system does not tell the memory of a process (Linux only); the time and output limits still hold',
    );
  }
}

/** The one runner of this server. */
export const jobRunner = new JobRunner(jobConfig);
