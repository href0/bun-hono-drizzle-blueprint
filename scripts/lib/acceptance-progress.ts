/**
 * What `bun run acceptance` shows while it runs: one line per step — on a terminal a live spinner
 * and timer, rewritten in place; in a pipe or a log file one line per finished step plus a
 * heartbeat — and the table at the end. Pure formatting + a reporter with injected output and
 * clock, so it is unit-tested.
 */

export interface StepLabel {
  /** Position over the steps of the combination, 1-based. */
  index: number;
  total: number;
  stage: string;
  title: string;
}

export type StepStatus = 'ok' | 'failed' | 'skipped';

export interface ProgressOutput {
  write: (text: string) => void;
  /** A terminal can rewrite the running line; a pipe or a file cannot. */
  isTTY: boolean;
  /** Width of the terminal; a longer live line would wrap and could not be redrawn. */
  columns?: number;
}

export interface Clock {
  now: () => number;
  /** Calls `tick` every `ms`; returns the function that stops it. */
  every: (ms: number, tick: () => void) => () => void;
}

export const REAL_CLOCK: Clock = {
  now: () => Date.now(),
  every: (ms, tick) => {
    const timer = setInterval(tick, ms);
    return () => {
      clearInterval(timer);
    };
  },
};

/** `3s` / `1m52s` / `1h02m` */
export const formatDuration = (ms: number): string => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return `${String(hours)}h${String(minutes).padStart(2, '0')}m`;
  return minutes > 0 ? `${String(minutes)}m${String(rest).padStart(2, '0')}s` : `${String(rest)}s`;
};

/** Back to the start of the line and erase it (ANSI EL): a shorter line leaves nothing behind. */
const ESC = '\u001b';
const REWRITE = `\r${ESC}[K`;
const WIDTH = 72;
const SYMBOL: Record<StepStatus, string> = { ok: '✓', failed: '✗', skipped: '-' };
const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const TICK_MS = 1000;
const HEARTBEAT_MS = 60_000;

const stepText = (step: StepLabel): string => {
  const counter = `[${String(step.index).padStart(String(step.total).length)}/${String(step.total)}]`;
  return `  ${counter} ${step.stage}  ${step.title} `;
};

const dotsFor = (text: string): string => '.'.repeat(Math.max(3, WIDTH - text.length));

/** `  [ 2/20] A  bun install ............ ✓ 31s` */
export const finishedLine = (
  step: StepLabel,
  status: StepStatus,
  ms: number,
  note = '',
): string => {
  const text = stepText(step);
  const time = status === 'skipped' ? '' : ` ${formatDuration(ms)}`;
  return `${text}${dotsFor(text)} ${SYMBOL[status]}${time}${note === '' ? '' : `  (${note})`}`;
};

const runningLine = (step: StepLabel, ms: number, frame: number): string => {
  const text = stepText(step);
  return `${text}${dotsFor(text)} ${SPINNER[frame % SPINNER.length] ?? ''} ${formatDuration(ms)} running`;
};

export class ProgressReporter {
  private stop: (() => void) | undefined;
  private startedAt = 0;
  private frame = 0;
  private current: StepLabel | undefined;

  constructor(
    private readonly out: ProgressOutput,
    private readonly clock: Clock = REAL_CLOCK,
  ) {}

  line(text: string): void {
    this.out.write(`${text}\n`);
  }

  begin(step: StepLabel): void {
    this.current = step;
    this.startedAt = this.clock.now();
    this.frame = 0;
    if (this.out.isTTY) {
      this.out.write(`${REWRITE}${runningLine(step, 0, 0)}`);
      this.stop = this.clock.every(TICK_MS, () => {
        this.frame += 1;
        this.out.write(
          `${REWRITE}${runningLine(step, this.clock.now() - this.startedAt, this.frame)}`,
        );
      });
    } else {
      this.stop = this.clock.every(HEARTBEAT_MS, () => {
        const elapsed = formatDuration(this.clock.now() - this.startedAt);
        this.line(`  ... ${step.title}: still running (${elapsed})`);
      });
    }
  }

  /** Ends the running step and prints its final line; returns the elapsed milliseconds. */
  end(status: Exclude<StepStatus, 'skipped'>): number {
    const step = this.current;
    this.stop?.();
    this.stop = undefined;
    const ms = this.clock.now() - this.startedAt;
    if (step !== undefined) {
      const text = finishedLine(step, status, ms);
      this.out.write(this.out.isTTY ? `${REWRITE}${text}\n` : `${text}\n`);
    }
    this.current = undefined;
    return ms;
  }

  /** A step that did not run: an earlier one failed, or this machine cannot run it. */
  skipped(step: StepLabel, reason: string): void {
    this.line(finishedLine(step, 'skipped', 0, reason));
  }
}

/** What `runCombo()` needs of a reporter. */
export type StepReporter = Pick<ProgressReporter, 'begin' | 'end' | 'skipped' | 'line'>;

/**
 * Several combinations at once: finished lines go up the screen, each marked with its combination,
 * and below them one live line per running combination. Without a terminal: the finished lines and
 * one heartbeat a minute that names what is running.
 */
export class ParallelProgress {
  private readonly running = new Map<string, { step: StepLabel; startedAt: number }>();
  private drawn = 0;
  private frame = 0;
  private readonly stop: () => void;

  constructor(
    private readonly out: ProgressOutput,
    private readonly clock: Clock = REAL_CLOCK,
  ) {
    this.stop = clock.every(out.isTTY ? TICK_MS : HEARTBEAT_MS, () => {
      this.frame += 1;
      if (out.isTTY) this.print('');
      else if (this.running.size > 0) out.write(`  ... still running: ${this.names()}\n`);
    });
  }

  reporterFor(name: string): StepReporter {
    const mark = (text: string): string =>
      text
        .split('\n')
        .map((line) => (line === '' ? '' : `${name} ${line}`))
        .join('\n');
    return {
      line: (text) => {
        this.print(`${mark(text)}\n`);
      },
      begin: (step) => {
        this.running.set(name, { step, startedAt: this.clock.now() });
        this.print('');
      },
      end: (status) => {
        const current = this.running.get(name);
        this.running.delete(name);
        if (current === undefined) return 0;
        const ms = this.clock.now() - current.startedAt;
        this.print(`${mark(finishedLine(current.step, status, ms))}\n`);
        return ms;
      },
      skipped: (step, reason) => {
        this.print(`${mark(finishedLine(step, 'skipped', 0, reason))}\n`);
      },
    };
  }

  /** Ends the live lines; what is written afterwards starts below them. */
  close(): void {
    this.stop();
    this.running.clear();
    this.print('');
  }

  private names(): string {
    return [...this.running]
      .map(
        ([name, { step, startedAt }]) =>
          `${name} ${step.title} (${formatDuration(this.clock.now() - startedAt)})`,
      )
      .join(', ');
  }

  /** Takes the live lines away, writes `text` in their place, and draws them again below it. */
  private print(text: string): void {
    if (!this.out.isTTY) {
      this.out.write(text);
      return;
    }
    const erase = this.drawn === 0 ? '' : `${ESC}[${String(this.drawn)}A\r${ESC}[J`;
    const width = (this.out.columns ?? 80) - 1;
    const live = [...this.running].map(([name, { step, startedAt }]) =>
      `${name} ${runningLine(step, this.clock.now() - startedAt, this.frame)}`.slice(0, width),
    );
    this.out.write(`${erase}${text}${live.map((line) => `${line}\n`).join('')}`);
    this.drawn = live.length;
  }
}

export interface StageResult {
  status: 'ok' | 'failed' | 'skipped';
  ms: number;
  /** Why the whole stage was skipped. */
  reason?: string;
}

export interface ComboResult {
  label: string;
  /** Per stage: ok / failed / skipped, with the time its steps took; a stage never reached is absent. */
  stages: Partial<Record<string, StageResult>>;
  failedStep?: string;
  logFile?: string;
}

/**
 * The verdict of a run without a failure. A stage no combination ran is named with its reason: a
 * plain "All passed" would claim what was never tested.
 */
export const passedText = (results: readonly ComboResult[]): string => {
  const untested = new Map<string, string>();
  for (const { stages } of results) {
    for (const [name, stage] of Object.entries(stages)) {
      if (stage?.status === 'skipped') untested.set(name, stage.reason ?? 'skipped');
    }
  }
  if (untested.size === 0) return 'All passed';
  const list = [...untested].map(([name, reason]) => `stage ${name} (${reason})`).join(', ');
  return `Passed, but not tested: ${list}`;
};

/** The table at the end: one row per combination, one column per stage. */
export const summaryTable = (
  results: readonly ComboResult[],
  stages: readonly string[],
): string => {
  const header = ['Combination', ...stages.map((stage) => `Stage ${stage}`), 'Total'];
  const rows = results.map((result) => {
    const total = Object.values(result.stages).reduce((sum, stage) => sum + (stage?.ms ?? 0), 0);
    return [
      result.label,
      ...stages.map((stage) => {
        const found = result.stages[stage];
        if (found === undefined) return '-';
        if (found.status === 'skipped') return '- skipped';
        return `${found.status === 'ok' ? '✓' : '✗'} ${formatDuration(found.ms)}`;
      }),
      formatDuration(total),
    ];
  });
  const all = [header, ...rows];
  const widths = header.map((_, column) =>
    Math.max(...all.map((row) => (row[column] ?? '').length)),
  );
  const format = (row: readonly string[]): string =>
    row
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join('  ')
      .trimEnd();
  const rule = widths.map((width) => '-'.repeat(width)).join('  ');
  return [format(header), rule, ...rows.map(format)].join('\n');
};
