import { describe, expect, it } from 'bun:test';
import { BoardProgress, guided, type BoardOutput } from './acceptance-board';
import type { StepLabel, StepReporter } from './acceptance-progress';

const ESC = String.fromCharCode(27);
const STAGES = ['A', 'A', 'A', 'B', 'C'];
const COMBOS = [
  { id: 1, label: 'new project: setup removes the examples' },
  { id: 2, label: 'setup --keep-examples: next to the examples' },
  { id: 3, label: 'setup --no-partner: without the gateway' },
  { id: 4, label: 'setup --no-partner, then feature:enable partner' },
];

const step = (index: number, title = `step ${String(index)}`): StepLabel => ({
  index,
  total: STAGES.length,
  stage: STAGES[index - 1] ?? '',
  title,
});

/** A terminal that keeps what is on it: cursor up, erase to the end of the line / the screen. */
class Screen implements BoardOutput {
  color = false;
  lines: string[] = [];
  private row = 0;

  constructor(
    public columns = 80,
    public rows = 24,
  ) {}

  write = (text: string): void => {
    for (const part of text.split(new RegExp(`(${ESC}\\[\\d*[AJKm]|\\n|\\r)`))) {
      const up = /\[(\d+)A$/.exec(part)?.at(1);
      if (up !== undefined) this.row -= Number(up);
      else if (part === '\n') this.row += 1;
      else if (part === `${ESC}[J`) this.lines.splice(this.row);
      else if (part !== '' && part !== '\r' && !part.startsWith(ESC)) this.lines[this.row] = part;
      if (this.row < 0) throw new Error('drawn above the top of the screen');
    }
  };
}

const setup = (options: { combos?: number; jobs?: number; screen?: Screen } = {}) => {
  const screen = options.screen ?? new Screen();
  const combos = COMBOS.slice(0, options.combos ?? 4);
  let now = 0;
  let tick: (() => void) | undefined;
  const board = new BoardProgress(
    combos,
    STAGES.map((stage) => ({ stage })),
    options.jobs ?? 4,
    screen,
    {
      now: () => now,
      every: (_ms, fn) => {
        tick = fn;
        return () => {
          tick = undefined;
        };
      },
    },
  );
  const advance = (ms: number): void => {
    now += ms;
    tick?.();
  };
  const run = (reporter: StepReporter, index: number, status: 'ok' | 'failed' = 'ok'): void => {
    reporter.begin(step(index));
    advance(1000);
    reporter.end(status);
  };
  const reporters = combos.map((combo) => board.reporterFor(combo));
  const [first] = reporters;
  return { screen, board, first, reporters, advance, run, ticking: () => tick !== undefined };
};

const rowOf = (screen: Screen, id: number): string =>
  screen.lines.find((line) => new RegExp(`^│ {2}\\S ${String(id)} `).test(line)) ?? '';

describe('BoardProgress', () => {
  it('names the run by its combinations and how many go at once', () => {
    expect(setup({ combos: 1, jobs: 1 }).screen.lines[1]).toBe('◇  Running combination 1');
    expect(setup({ jobs: 1 }).screen.lines[1]).toBe('◇  Running 4 combinations, one after another');
    expect(setup({ jobs: 3 }).screen.lines[1]).toBe('◇  Running 4 combinations, 3 at once');
  });

  it('a row per combination: stages, steps done, time; the running step below it', () => {
    const { screen, first, run, advance } = setup();
    first.start();
    for (const index of [1, 2, 3]) run(first, index);
    first.begin(step(4, 'the gates'));
    advance(65_000);
    expect(rowOf(screen, 1)).toMatch(
      /^│ {2}[◒◐◓◑] 1 {2}new project +A ✓ {2}B • {2}C · {2}3\/5 +1m08s$/,
    );
    expect(screen.lines[screen.lines.indexOf(rowOf(screen, 1)) + 1]).toBe(
      '│       the gates  1m05s',
    );
    expect(rowOf(screen, 2)).toMatch(/^│ {2}○ 2 {2}setup --keep-examples +A · .*0\/5 {2}waiting$/);
    expect(screen.lines.at(-1)).toBe(`│  ${'━'.repeat(4)}${'─'.repeat(26)}  3/20 steps  1m08s`);
  });

  it('redraws in place: the screen does not grow with the steps', () => {
    const { screen, first, run, advance } = setup();
    first.start();
    first.begin(step(1));
    const height = screen.lines.length;
    for (let i = 0; i < 20; i += 1) advance(120);
    first.end('ok');
    run(first, 2);
    first.begin(step(3));
    expect(screen.lines).toHaveLength(height);
  });

  it('a finished combination keeps its time; a stage with only skipped steps is not passed', () => {
    const { screen, first, run, advance } = setup();
    first.start();
    for (const index of [1, 2, 3, 4]) run(first, index);
    first.skipped(step(5), 'no database');
    advance(60_000);
    expect(rowOf(screen, 1)).toMatch(/^│ {2}◇ 1 .*A ✓ {2}B ✓ {2}C – {2}5\/5 +4s$/);
  });

  it('shows the last finished steps only where there is room: 4, 2, then none', () => {
    const recent = (jobs: number, rows = 24): string[] => {
      const { screen, first, run } = setup({ jobs, screen: new Screen(80, rows) });
      first.start();
      for (const index of [1, 2, 3]) run(first, index);
      first.skipped(step(4), 'not here');
      first.begin(step(5));
      return screen.lines.filter((line) => /^│ {7}[✓-]/.test(line)).map((line) => line.slice(8));
    };
    const all = ['✓ step 1  1s', '✓ step 2  1s', '✓ step 3  1s', '- step 4  (not here)'];
    expect(recent(1)).toEqual(all);
    expect(recent(2)).toEqual(all.slice(2));
    expect(recent(4)).toEqual([]);
    // Four rows, the running step, the meter: 7 lines, so 10 leave room for 2 finished steps.
    expect(recent(1, 10)).toEqual(all.slice(2));
  });

  it('a failure stays above the board and ends the row', () => {
    const { screen, first, reporters, run } = setup();
    first.start();
    run(first, 1);
    run(first, 2, 'failed');
    first.line('expected: x\nactual: y');
    first.skipped(step(3), 'an earlier step failed');
    const at = screen.lines.indexOf('■  Combination 1 failed at step 2/5, stage A (1s)');
    expect(at).toBe(3);
    expect(screen.lines.slice(at + 1, at + 5)).toEqual([
      '│  step 2',
      '│  expected: x',
      '│  actual: y',
      '│',
    ]);
    expect(rowOf(screen, 1)).toMatch(/^│ {2}■ 1 .*A ✗ {2}B · {2}C · {2}2\/5 +2s$/);
    reporters[1]?.start();
    expect(screen.lines[at]).toStartWith('■  Combination 1 failed');
  });

  it('the last step failing is a failure, not a pass', () => {
    const { screen, first, run } = setup();
    first.start();
    for (const index of [1, 2, 3, 4]) run(first, index);
    run(first, 5, 'failed');
    expect(rowOf(screen, 1)).toMatch(/^│ {2}■ 1 .*C ✗ {2}5\/5/);
  });

  it('closing marks what still runs as stopped and shows nothing it reports afterwards', () => {
    const { screen, board, first, ticking } = setup();
    first.start();
    first.begin(step(1));
    board.close();
    board.close();
    expect(ticking()).toBe(false);
    expect(rowOf(screen, 1)).toStartWith('│  ■ 1 ');
    const before = [...screen.lines];
    first.end('failed');
    first.line('killed');
    first.skipped(step(2), 'an earlier step failed');
    expect(screen.lines).toEqual(before);
  });

  it('never writes a line as wide as the terminal, nor more lines than it has', () => {
    for (const [columns, rows] of [
      [80, 24],
      [50, 24],
      [20, 6],
    ] as const) {
      const { screen, reporters } = setup({ jobs: 4, screen: new Screen(columns, rows) });
      for (const reporter of reporters) {
        reporter.start();
        reporter.begin(step(1, 'a title that is much longer than a narrow terminal is wide'));
      }
      expect(Math.max(...screen.lines.map((line) => line.length))).toBeLessThan(
        Math.max(columns, '◇  Running 4 combinations, 4 at once'.length + 1),
      );
      expect(screen.lines.length - 3).toBeLessThan(rows);
    }
  });

  it('finds its first line again when a narrower terminal wrapped the board', () => {
    const { screen, first } = setup({ combos: 1, jobs: 1 });
    first.start();
    const written: string[] = [];
    screen.write = (text) => written.push(text);
    screen.columns = 40;
    first.begin(step(1));
    // Row (56 wide) and meter (53 wide) now take two lines each, the empty one between them one.
    expect(written[0]).toStartWith(`${ESC}[5A`);
  });

  it('colours only when asked, and without counting them in the width', () => {
    const plain = setup();
    const colored = new Screen();
    colored.color = true;
    const raw: string[] = [];
    const write = colored.write;
    colored.write = (text) => {
      raw.push(text);
      write(text);
    };
    const { first } = setup({ screen: colored });
    first.start();
    expect(raw.join('')).toContain(`${ESC}[35m`);
    expect(plain.screen.lines.join('')).not.toContain(ESC);
  });

  it('refuses a combination that is not part of the run, and an end without a step', () => {
    const { board, first } = setup({ combos: 1 });
    expect(() => board.reporterFor({ id: 9, label: 'x' })).toThrow('not on the board');
    expect(first.end('ok')).toBe(0);
  });
});

describe('guided', () => {
  it('puts the text behind the line of the session', () => {
    expect(guided('one\n\ntwo', false)).toBe('│\n│  one\n│\n│  two');
  });
});
