import { describe, expect, it } from 'bun:test';
import {
  finishedLine,
  formatDuration,
  passedText,
  ParallelProgress,
  ProgressReporter,
  summaryTable,
  type Clock,
  type StepLabel,
} from './acceptance-progress';

const STEP: StepLabel = { index: 2, total: 12, stage: 'A', title: 'bun install' };

/** A clock moved by hand; `tick()` fires the interval as if `ms` passed. */
const manualClock = (): Clock & { advance: (ms: number) => void; ticks: number } => {
  let now = 0;
  let tick: (() => void) | undefined;
  const clock = {
    ticks: 0,
    now: () => now,
    every: (_ms: number, fn: () => void) => {
      tick = fn;
      return () => {
        tick = undefined;
      };
    },
    advance: (ms: number) => {
      now += ms;
      clock.ticks += 1;
      tick?.();
    },
  };
  return clock;
};

describe('formatDuration', () => {
  it('seconds, minutes, hours', () => {
    expect(formatDuration(-5)).toBe('0s');
    expect(formatDuration(3_400)).toBe('3s');
    expect(formatDuration(112_000)).toBe('1m52s');
    expect(formatDuration(3_720_000)).toBe('1h02m');
  });
});

describe('finishedLine', () => {
  it('aligns the result after dots', () => {
    const line = finishedLine(STEP, 'ok', 31_000);
    expect(line).toMatch(/^ {2}\[ 2\/12\] A {2}bun install \.+ ✓ 31s$/);
    expect(finishedLine(STEP, 'skipped', 0, '--no-db')).toMatch(/\.+ - {2}\(--no-db\)$/);
    expect(finishedLine(STEP, 'failed', 2_000)).toMatch(/✗ 2s$/);
  });
});

describe('ProgressReporter', () => {
  it('on a terminal: a live spinner and timer, rewritten in place, then the final line', () => {
    const clock = manualClock();
    const out: string[] = [];
    const reporter = new ProgressReporter({ write: (text) => out.push(text), isTTY: true }, clock);
    reporter.begin(STEP);
    clock.advance(1000);
    clock.advance(1000);
    expect(reporter.end('ok')).toBe(2000);
    expect(out[0]).toContain('0s running');
    const rewrite = `\r${String.fromCharCode(27)}[K`;
    expect(out[1]?.startsWith(rewrite)).toBe(true);
    expect(out[1]).toEndWith('⠙ 1s running');
    expect(out[2]).toContain('⠹ 2s running');
    expect(out[3]?.startsWith(rewrite)).toBe(true);
    expect(out[3]).toEndWith('✓ 2s\n');
  });

  it('in a pipe: a heartbeat line while it runs, one line when it ends', () => {
    const clock = manualClock();
    const out: string[] = [];
    const reporter = new ProgressReporter({ write: (text) => out.push(text), isTTY: false }, clock);
    reporter.begin(STEP);
    clock.advance(60_000);
    reporter.end('failed');
    reporter.skipped(STEP, 'an earlier step failed');
    reporter.line('done');
    expect(out).toEqual([
      '  ... bun install: still running (1m00s)\n',
      `${finishedLine(STEP, 'failed', 60_000)}\n`,
      `${finishedLine(STEP, 'skipped', 0, 'an earlier step failed')}\n`,
      'done\n',
    ]);
  });

  it('end without a running step prints nothing', () => {
    const out: string[] = [];
    const reporter = new ProgressReporter(
      { write: (text) => out.push(text), isTTY: true },
      manualClock(),
    );
    expect(reporter.end('ok')).toBe(0);
    expect(out).toEqual([]);
  });
});

describe('passedText', () => {
  const ok = { status: 'ok', ms: 1 } as const;

  it('claims everything only when every stage ran', () => {
    expect(passedText([{ label: '1', stages: { A: ok, C: ok } }])).toBe('All passed');
  });

  it('names a stage that was not tested, once, with its reason', () => {
    const stages = {
      A: ok,
      C: { status: 'skipped', ms: 0, reason: '--no-db' },
      D: { status: 'skipped', ms: 0, reason: 'Docker is not running' },
    } as const;
    expect(
      passedText([
        { label: '1', stages },
        { label: '2', stages },
      ]),
    ).toBe('Passed, but not tested: stage C (--no-db), stage D (Docker is not running)');
  });
});

describe('summaryTable', () => {
  it('one row per combination, one column per stage, aligned', () => {
    const table = summaryTable(
      [
        {
          label: '1 — new project',
          stages: {
            A: { status: 'ok', ms: 90_000 },
            B: { status: 'failed', ms: 30_000 },
          },
          failedStep: 'x',
        },
        {
          label: '2 — keep',
          stages: { A: { status: 'ok', ms: 60_000 }, C: { status: 'skipped', ms: 0 } },
        },
      ],
      ['A', 'B', 'C'],
    );
    expect(table.split('\n')).toEqual([
      'Combination      Stage A  Stage B  Stage C    Total',
      '---------------  -------  -------  ---------  -----',
      '1 — new project  ✓ 1m30s  ✗ 30s    -          2m00s',
      '2 — keep         ✓ 1m00s  -        - skipped  1m00s',
    ]);
  });
});

describe('ParallelProgress', () => {
  const step = (title: string): { index: number; total: number; stage: string; title: string } => ({
    index: 1,
    total: 9,
    stage: 'A',
    title,
  });
  const setup = (isTTY: boolean) => {
    const written: string[] = [];
    const ticks: (() => void)[] = [];
    let now = 0;
    const clock = {
      now: () => now,
      every: (_ms: number, fn: () => void) => {
        ticks.push(fn);
        return () => ticks.splice(0);
      },
    };
    const progress = new ParallelProgress(
      { write: (text) => written.push(text), isTTY, columns: 60 },
      clock,
    );
    const advance = (ms: number): void => {
      now += ms;
      for (const tick of ticks) tick();
    };
    return { progress, written, ticks, advance };
  };

  it('keeps one live line per running combination below the finished ones', () => {
    const { progress, written, ticks } = setup(true);
    const [one, two] = [progress.reporterFor('c1'), progress.reporterFor('c2')];
    one.begin(step('Clone'));
    two.begin(step('Install'));
    written.length = 0;
    one.end('ok');
    const text = written.join('');
    // Two live lines are taken away, the finished one is written, the other is drawn again.
    expect(text).toStartWith('\u001b[2A\r\u001b[J');
    const lines = text.slice(text.indexOf('J') + 1).split('\n');
    expect(lines[0]).toStartWith('c1 ');
    expect(lines[0]).toContain('✓');
    expect(lines[1]).toStartWith('c2 ');
    expect(lines[1]?.length).toBeLessThan(60);
    expect(lines).toHaveLength(3);
    progress.close();
    expect(ticks).toEqual([]);
  });

  it('without a terminal: finished lines, and a heartbeat that names what runs', () => {
    const { progress, written, advance } = setup(false);
    const [one, two] = [progress.reporterFor('c1'), progress.reporterFor('c2')];
    advance(60_000);
    expect(written).toEqual([]);
    one.begin(step('Clone'));
    two.begin(step('Install'));
    advance(60_000);
    expect(written.join('')).toContain('still running: c1 Clone (1m00s), c2 Install (1m00s)');
    written.length = 0;
    two.skipped(step('Docker'), 'no Docker');
    one.line('\nfailed\nlog');
    expect(written.at(0)).toStartWith('c2 ');
    expect(written.at(1)).toBe('\nc1 failed\nc1 log\n');
    expect(one.end('failed')).toBe(60_000);
    expect(one.end('failed')).toBe(0);
  });
});
