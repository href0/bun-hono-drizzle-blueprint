import { describe, expect, it } from 'bun:test';
import {
  finishedLine,
  formatDuration,
  passedText,
  LineProgress,
  summaryTable,
  type StepLabel,
} from './acceptance-progress';

const STEP: StepLabel = { index: 2, total: 12, stage: 'A', title: 'bun install' };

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

  it('cuts the labels to the width of a terminal, never the times', () => {
    const result = {
      label: '1 — a long label',
      stages: { A: { status: 'ok', ms: 1000 } },
    } as const;
    const table = (width: number): string[] => summaryTable([result], ['A'], width).split('\n');
    expect(table(29)).toContain('1 — a long l…  ✓ 1s     1s');
    expect(table(10).at(-1)).toBe('1 — a long…  ✓ 1s     1s');
  });
});

describe('LineProgress', () => {
  const setup = (marked: boolean) => {
    const written: string[] = [];
    const ticks: (() => void)[] = [];
    let now = 0;
    const progress = new LineProgress({ write: (text) => written.push(text) }, marked, {
      now: () => now,
      every: (_ms, tick) => {
        ticks.push(tick);
        return () => ticks.splice(0);
      },
    });
    const advance = (ms: number): void => {
      now += ms;
      for (const tick of ticks) tick();
    };
    return { progress, written, ticks, advance };
  };
  const step = (title: string): StepLabel => ({ ...STEP, title });

  it('one at a time: a line per finished step and a heartbeat, without a mark', () => {
    const { progress, written, ticks, advance } = setup(false);
    const reporter = progress.reporterFor({ id: 1, label: 'new project' });
    advance(60_000);
    reporter.start();
    reporter.begin(STEP);
    advance(60_000);
    expect(reporter.end('failed')).toBe(60_000);
    expect(reporter.end('failed')).toBe(0);
    reporter.skipped(STEP, 'an earlier step failed');
    reporter.line('done');
    expect(written).toEqual([
      '\nCombination 1 — new project\n',
      '  ... still running: bun install (1m00s)\n',
      `${finishedLine(STEP, 'failed', 60_000)}\n`,
      `${finishedLine(STEP, 'skipped', 0, 'an earlier step failed')}\n`,
      'done\n',
    ]);
    progress.close();
    expect(ticks).toEqual([]);
  });

  it('several at once: every line is marked, the heartbeat names all that runs', () => {
    const { progress, written, advance } = setup(true);
    const [one, two] = [1, 2].map((id) => progress.reporterFor({ id, label: 'x' }));
    one.begin(step('Clone'));
    two.begin(step('Install'));
    advance(60_000);
    expect(written).toEqual(['  ... still running: c1 Clone (1m00s), c2 Install (1m00s)\n']);
    written.length = 0;
    two.end('ok');
    one.line('\nfailed\nlog');
    expect(written.at(0)).toStartWith('c2   [ 2/12] A  Install ');
    expect(written.at(1)).toBe('\nc1 failed\nc1 log\n');
  });
});
