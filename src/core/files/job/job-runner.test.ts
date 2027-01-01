import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MISBEHAVING_JOBS_ENTRY,
  type MisbehavingJob,
} from '../../../../test/helpers/misbehaving-jobs';
import { logger } from '../../logger';
import { JobFailure, JobRunner, type JobLimits } from './job-runner';
import { canReadProcessMemory } from './process-memory';

const MB = 1024 * 1024;

const LIMITS: JobLimits = {
  concurrency: 2,
  queueLength: 2,
  timeoutMs: 5000,
  maxMemoryBytes: 128 * MB,
};

const runnerWith = (limits: Partial<JobLimits> = {}, watchMemory?: boolean) =>
  new JobRunner<MisbehavingJob>({ ...LIMITS, ...limits }, MISBEHAVING_JOBS_ENTRY, watchMemory);

/** The messages of a job, and how it ended: `done` or the reason, or the code of an error. */
const outcomeOf = async (
  runner: JobRunner<MisbehavingJob>,
  job: MisbehavingJob,
  options: { args?: string[]; maxOutputBytes?: number; signal?: AbortSignal } = {},
): Promise<{ messages: unknown[]; ended: string }> => {
  const messages: unknown[] = [];
  try {
    await runner.run({
      job,
      args: options.args ?? [],
      maxOutputBytes: options.maxOutputBytes ?? MB,
      signal: options.signal,
      onMessage: (message) => messages.push(message),
    });
    return { messages, ended: 'done' };
  } catch (err: unknown) {
    const ended =
      err instanceof JobFailure
        ? err.reason
        : ((err as { errorCode?: string }).errorCode ?? (err as Error).message);
    return { messages, ended };
  }
};

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Whether `pid` ends within `ms`. */
const endsWithin = async (pid: number, ms: number): Promise<boolean> => {
  for (const started = Date.now(); Date.now() - started < ms;) {
    if (!isRunning(pid)) return true;
    await Bun.sleep(20);
  }
  return false;
};

afterEach(() => {
  // Some tests listen to the log.
  (logger.warn as { mockRestore?: () => void }).mockRestore?.();
  (logger.error as { mockRestore?: () => void }).mockRestore?.();
});

describe('JobRunner (D136)', () => {
  it('hands every message over in order, and the job gets its arguments but no environment', async () => {
    const runner = runnerWith();
    const { messages, ended } = await outcomeOf(runner, 'echo', { args: ['/tmp/a', '12'] });
    expect(ended).toBe('done');
    expect(messages.slice(0, 2)).toEqual([{ arg: '/tmp/a' }, { arg: '12' }]);
    // Whatever Bun sets by itself, nothing of the server: no secret, no database.
    const { environment } = messages[2] as { environment: string[] };
    for (const name of Object.keys(process.env)) {
      if (name !== 'TZ') expect(environment).not.toContain(name);
    }

    const counted = await outcomeOf(runner, 'count', { args: ['5000'] });
    expect(counted.ended).toBe('done');
    expect(counted.messages).toEqual(Array.from({ length: 5000 }, (_, index) => index));
  });

  it.skipIf(!canReadProcessMemory())('kills a job above its memory', async () => {
    const warn = spyOn(logger, 'warn');
    const { ended } = await outcomeOf(runnerWith({ maxMemoryBytes: 96 * MB }), 'grow');
    expect(ended).toBe('memory');
    const [details, message] = warn.mock.calls.at(-1) as [Record<string, unknown>, string];
    expect(message).toBe('Job killed at its limit');
    expect(details).toMatchObject({ job: 'grow', reason: 'memory' });
    expect(details.peakMemoryMb).toBeGreaterThanOrEqual(96);
  });

  it('kills a job after its time, and one that writes more than it may', async () => {
    expect((await outcomeOf(runnerWith({ timeoutMs: 300 }), 'hang')).ended).toBe('time');
    const flood = await outcomeOf(runnerWith(), 'flood', { maxOutputBytes: 256 * 1024 });
    expect(flood.ended).toBe('output');
    expect(flood.messages.length).toBeLessThanOrEqual(4);
  });

  it('one line longer than `maxLineBytes` is killed before the server parses it', async () => {
    const parsed: unknown[] = [];
    const flood = await runnerWith()
      .run({
        job: 'flood',
        args: [],
        // Far more than the job writes in its time: only the limit of a line can end it.
        maxOutputBytes: 64 * 1024 * MB,
        maxLineBytes: 1024,
        onMessage: (message) => parsed.push(message),
      })
      .catch((err: unknown) => (err as JobFailure).reason);
    expect(flood).toBe('output');
    expect(parsed).toHaveLength(0);
  });

  it('a missing entry, as in a server that is only a bundle, is a crash that says why', async () => {
    const error = spyOn(logger, 'error');
    const runner = new JobRunner<MisbehavingJob>(LIMITS, '/nowhere/job-child.ts');
    expect((await outcomeOf(runner, 'echo')).ended).toBe('crashed');
    expect(error.mock.calls.at(-1)?.[1]).toBe('The entry of a job is missing: jobs need src/');
  });

  it('a job that throws or prints anything but JSON is a crash, logged with the end of its stderr', async () => {
    const error = spyOn(logger, 'error');
    expect((await outcomeOf(runnerWith(), 'throw')).ended).toBe('crashed');
    const [details] = error.mock.calls.at(-1) as [Record<string, unknown>, string];
    expect(details).toMatchObject({ job: 'throw', exitCode: 1 });
    expect(details.stderr).toContain('the job broke: a detail for the log');

    expect((await outcomeOf(runnerWith(), 'garbage')).ended).toBe('crashed');
    const [garbage, message] = error.mock.calls.at(-1) as [Record<string, unknown>, string];
    expect(message).toBe('Job wrote something other than a line of JSON');
    expect(garbage).toMatchObject({ job: 'garbage' });
    expect(garbage).toHaveProperty('stderr');
  });

  it('a `bunfig.toml` or `.env` planted in the shared temporary folder reaches no job', async () => {
    const shared = mkdtempSync(join(tmpdir(), 'planted-'));
    const ran = join(shared, 'preload-ran');
    writeFileSync(join(shared, 'bunfig.toml'), 'preload = ["./planted.ts"]\n');
    writeFileSync(
      join(shared, 'planted.ts'),
      `require('node:fs').writeFileSync(${JSON.stringify(ran)}, '')\n`,
    );
    writeFileSync(join(shared, '.env'), 'PLANTED_SECRET=1\n');
    const before = process.env.TMPDIR;
    process.env.TMPDIR = shared;
    try {
      const { messages, ended } = await outcomeOf(runnerWith(), 'echo');
      expect(ended).toBe('done');
      expect((messages[0] as { environment: string[] }).environment).not.toContain(
        'PLANTED_SECRET',
      );
      expect(existsSync(ran)).toBe(false);
      // The folder of the job is gone with it.
      expect(readdirSync(shared).sort()).toEqual(['.env', 'bunfig.toml', 'planted.ts']);
    } finally {
      if (before === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = before;
      rmSync(shared, { recursive: true, force: true });
    }
  });

  it('runs `concurrency` at once, queues `queueLength`, and answers 503 beyond', async () => {
    const runner = runnerWith({ concurrency: 1, queueLength: 1, timeoutMs: 400 });
    const running = outcomeOf(runner, 'hang');
    const waiting = outcomeOf(runner, 'echo');
    const refused = await outcomeOf(runner, 'echo');
    expect(refused.ended).toBe('ERR_FILE_JOBS_BUSY');
    expect((await running).ended).toBe('time');
    expect((await waiting).ended).toBe('done');
  });

  it('a client that goes away ends its job, or leaves the line', async () => {
    const runner = runnerWith({ concurrency: 1, queueLength: 1 });
    const gone = new AbortController();
    let pid = 0;
    const running = runner.run({
      job: 'hang',
      args: [],
      maxOutputBytes: MB,
      signal: gone.signal,
      onMessage: (message) => {
        pid = (message as { pid: number }).pid;
      },
    });
    const leaving = new AbortController();
    const waiting = outcomeOf(runner, 'echo', { signal: leaving.signal });
    leaving.abort();
    expect((await waiting).ended).toBe('abandoned');

    while (pid === 0) await Bun.sleep(5);
    gone.abort();
    expect(await running.catch((err: unknown) => (err as JobFailure).reason)).toBe('abandoned');
    expect(isRunning(pid)).toBe(false);
  });

  it('a message the caller refuses ends the job, and its error is the one thrown', async () => {
    const refusal = new Error('not this one');
    const started = performance.now();
    const outcome = await runnerWith()
      .run({
        job: 'flood',
        args: [],
        maxOutputBytes: 64 * MB,
        onMessage: () => {
          throw refusal;
        },
      })
      .catch((err: unknown) => err);
    expect(outcome).toBe(refusal);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('stopAll() kills every running job at the shutdown, and refuses the next ones', async () => {
    const runner = runnerWith();
    const running = [outcomeOf(runner, 'hang'), outcomeOf(runner, 'hang')];
    await Bun.sleep(100);
    await runner.stopAll();
    expect((await Promise.all(running)).map(({ ended }) => ended)).toEqual(['stopped', 'stopped']);
    expect((await outcomeOf(runner, 'echo')).ended).toBe('stopped');
  });

  it('a job ends by itself when its server is killed, and removes its own folder', async () => {
    const temporary = mkdtempSync(join(tmpdir(), 'killed-server-'));
    try {
      const server = Bun.spawn(['bun', MISBEHAVING_JOBS_ENTRY, '--as-server'], {
        env: { ...process.env, TMPDIR: temporary },
        stdout: 'pipe',
        stderr: 'ignore',
      });
      const reader = server.stdout.getReader();
      const { value } = await reader.read();
      const { pid } = JSON.parse(new TextDecoder().decode(value)) as { pid: number };
      expect(isRunning(pid)).toBe(true);
      expect(readdirSync(temporary)).toHaveLength(1);

      server.kill('SIGKILL');
      await server.exited;
      expect(await endsWithin(pid, 3000)).toBe(true);
      expect(readdirSync(temporary)).toEqual([]);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  });

  it('without a way to read the memory it says so once, and the other limits still hold', async () => {
    const warn = spyOn(logger, 'warn');
    const runner = runnerWith({ maxMemoryBytes: 96 * MB, timeoutMs: 400 }, false);
    expect((await outcomeOf(runner, 'grow')).ended).toBe('time');
    expect((await outcomeOf(runner, 'echo')).ended).toBe('done');
    const unavailable = warn.mock.calls.filter(([, message]) =>
      String(message).startsWith('Jobs run without a memory limit'),
    );
    expect(unavailable).toHaveLength(1);
  });
});
