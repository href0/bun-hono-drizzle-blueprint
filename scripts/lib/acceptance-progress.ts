/**
 * What `bun run acceptance` reports while it runs without a terminal (a pipe, a log file, an AI
 * agent) — one line per finished step plus a heartbeat — and the table at the end. On a terminal
 * the board of acceptance-board.ts takes the place of the lines. Pure formatting + a reporter with
 * injected output and clock, so it is unit-tested.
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

const WIDTH = 72;
const SYMBOL: Record<StepStatus, string> = { ok: '✓', failed: '✗', skipped: '-' };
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

/** Which combination a reporter speaks for. */
export interface ComboName {
  id: number;
  label: string;
}

/** What `runCombo()` tells while it works through the steps. */
export interface StepReporter {
  /** The combination starts. */
  start: () => void;
  begin: (step: StepLabel) => void;
  /** Ends the running step; returns the milliseconds it took. */
  end: (status: Exclude<StepStatus, 'skipped'>) => number;
  /** A step that did not run: an earlier one failed, or this machine cannot run it. */
  skipped: (step: StepLabel, reason: string) => void;
  line: (text: string) => void;
}

/** What a run shows of its combinations: these lines, or the board of a terminal. */
export interface RunProgress {
  reporterFor: (combo: ComboName) => StepReporter;
  /** Ends the live part; what is written afterwards starts below it. */
  close: () => void;
}

/**
 * One line per finished step and a heartbeat every minute that names what is running. With several
 * combinations at once (`marked`) every line starts with its combination, `c1` … `c4`.
 */
export class LineProgress implements RunProgress {
  private readonly running = new Map<string, { step: StepLabel; startedAt: number }>();
  private readonly stop: () => void;

  constructor(
    private readonly out: ProgressOutput,
    private readonly marked: boolean,
    private readonly clock: Clock = REAL_CLOCK,
  ) {
    this.stop = clock.every(HEARTBEAT_MS, () => {
      if (this.running.size > 0) out.write(`  ... still running: ${this.names()}\n`);
    });
  }

  reporterFor({ id, label }: ComboName): StepReporter {
    const name = this.marked ? `c${String(id)} ` : '';
    const line = (text: string): void => {
      const lines = text.split('\n').map((part) => (part === '' ? '' : `${name}${part}`));
      this.out.write(`${lines.join('\n')}\n`);
    };
    return {
      line,
      start: () => {
        line(`\nCombination ${String(id)} — ${label}`);
      },
      begin: (step) => {
        this.running.set(name, { step, startedAt: this.clock.now() });
      },
      end: (status) => {
        const current = this.running.get(name);
        if (current === undefined) return 0;
        this.running.delete(name);
        const ms = this.clock.now() - current.startedAt;
        line(finishedLine(current.step, status, ms));
        return ms;
      },
      skipped: (step, reason) => {
        line(finishedLine(step, 'skipped', 0, reason));
      },
    };
  }

  close(): void {
    this.stop();
    this.running.clear();
  }

  private names(): string {
    return [...this.running]
      .map(
        ([name, { step, startedAt }]) =>
          `${name}${step.title} (${formatDuration(this.clock.now() - startedAt)})`,
      )
      .join(', ');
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

/** `text`, at most `width` characters; `…` marks what was left out. */
export const cut = (text: string, width: number): string =>
  text.length <= width ? text : `${text.slice(0, Math.max(0, width - 1))}…`;

/**
 * The table at the end: one row per combination, one column per stage. On a terminal `width` cuts
 * the labels, so that a row does not wrap.
 */
export const summaryTable = (
  results: readonly ComboResult[],
  stages: readonly string[],
  width = Number.POSITIVE_INFINITY,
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
  const others = widths.slice(1).reduce((sum, other) => sum + other + 2, 0);
  widths[0] = Math.max(header[0]?.length ?? 0, Math.min(widths[0] ?? 0, width - others));
  const format = ([label = '', ...cells]: readonly string[]): string =>
    [cut(label, widths[0] ?? 0), ...cells]
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join('  ')
      .trimEnd();
  const rule = widths.map((width) => '-'.repeat(width)).join('  ');
  return [format(header), rule, ...rows.map(format)].join('\n');
};
