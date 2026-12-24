/**
 * What `bun run acceptance` draws on a terminal: one board, redrawn in place, in the style of the
 * prompts before it — a row per combination with its stages, the step it is at, and the progress of
 * the whole run. The same board serves one combination at a time and several at once.
 *
 * Drawn here and not with clack: its spinner answers Ctrl+C with `process.exit(0)`, so the
 * databases and servers of the run would stay behind, and two spinners overwrite each other.
 */
import {
  cut,
  formatDuration,
  REAL_CLOCK,
  type Clock,
  type ComboName,
  type ProgressOutput,
  type RunProgress,
  type StepLabel,
  type StepReporter,
} from './acceptance-progress';
import { painter } from './commands';

export interface BoardOutput extends ProgressOutput {
  /** Size of the terminal, read at every draw: it can change during the run. */
  columns: number;
  rows: number;
  color: boolean;
}

type Paint = (text: string) => string;
/** A piece of a line: painted after the line was cut, as a colour code has no width. */
type Segment = readonly [text: string, paint?: Paint];
type Line = readonly Segment[];

interface StageCount {
  done: number;
  passed: number;
  failed: boolean;
}

interface Row {
  id: string;
  name: string;
  state: 'waiting' | 'running' | 'passed' | 'failed' | 'stopped';
  startedAt: number;
  ms: number;
  done: number;
  step?: { label: StepLabel; startedAt: number };
  /** The finished steps, oldest first. */
  finished: string[];
  stages: Map<string, StageCount>;
}

const ESC = '\u001b';
const BAR = '│';
const FRAMES = ['◒', '◐', '◓', '◑'];
const TICK_MS = 120;
const METER_WIDTH = 30;
const MIN_NAME_WIDTH = 12;
/** Finished steps shown above the running one, by how many combinations run at once. */
const RECENT_STEPS: Partial<Record<number, number>> = { 1: 4, 2: 2 };

const widthOf = (line: Line): number => line.reduce((sum, [text]) => sum + text.length, 0);

/** The line, at most `width` characters: a longer one would wrap and could not be redrawn. */
const clip = (line: Line, width: number): Line => {
  let left = width;
  return line.map(([text, paint]) => {
    const part = text.slice(0, left);
    left -= part.length;
    return paint === undefined ? [part] : [part, paint];
  });
};

const painted = (line: Line): string =>
  line.map(([text, paint]) => (paint === undefined || text === '' ? text : paint(text))).join('');

/** `text` behind the vertical line that joins the prompts, after an empty one. */
export const guided = (text: string, color: boolean): string => {
  const bar = painter(color).gray(BAR);
  return ['', ...text.split('\n')]
    .map((line) => (line === '' ? bar : `${bar}  ${line}`))
    .join('\n');
};

export class BoardProgress implements RunProgress {
  private readonly rows: Row[];
  private readonly stages: ReadonlyMap<string, number>;
  private readonly paint: ReturnType<typeof painter>;
  private readonly startedAt: number;
  private readonly stop: () => void;
  /** Widths of the lines on the screen, to find their start again after a resize. */
  private drawn: number[] = [];
  private frame = 0;
  private closed = false;

  constructor(
    combos: readonly ComboName[],
    private readonly steps: readonly { stage: string }[],
    private readonly jobs: number,
    private readonly out: BoardOutput,
    private readonly clock: Clock = REAL_CLOCK,
  ) {
    this.paint = painter(out.color);
    this.startedAt = clock.now();
    const stages = new Map<string, number>();
    for (const { stage } of steps) stages.set(stage, (stages.get(stage) ?? 0) + 1);
    this.stages = stages;
    this.rows = combos.map(({ id, label }) => ({
      id: String(id),
      name: label.split(': ')[0] ?? label,
      state: 'waiting',
      startedAt: 0,
      ms: 0,
      done: 0,
      finished: [],
      stages: new Map(),
    }));
    const { gray, green } = this.paint;
    out.write(`${gray(BAR)}\n${green('◇')}  ${this.title()}\n${gray(BAR)}\n`);
    this.draw();
    this.stop = clock.every(TICK_MS, () => {
      this.frame += 1;
      this.draw();
    });
  }

  reporterFor({ id }: ComboName): StepReporter {
    const row = this.rows.find((candidate) => candidate.id === String(id));
    if (row === undefined) throw new Error(`combination ${String(id)} is not on the board`);
    return {
      start: () => {
        row.state = 'running';
        row.startedAt = this.clock.now();
        this.draw();
      },
      begin: (label) => {
        row.step = { label, startedAt: this.clock.now() };
        this.draw();
      },
      end: (status) => this.end(row, status),
      skipped: (label, reason) => {
        // After a failure nothing runs any more: the row keeps the step it stopped at.
        if (row.state !== 'running') return;
        this.finish(row, label, `- ${label.title}  (${reason})`, 'skipped');
        this.draw();
      },
      line: (text) => {
        const lines = text.split('\n').map((line): Line => [[BAR, this.paint.gray], [`  ${line}`]]);
        this.draw([...lines, [[BAR, this.paint.gray]]]);
      },
    };
  }

  /**
   * The last state stays on the screen. What still runs was interrupted: its steps fail because of
   * that, so nothing they report afterwards is shown.
   */
  close(): void {
    if (this.closed) return;
    this.stop();
    for (const row of this.rows) if (row.state === 'running') this.settle(row, 'stopped');
    this.draw();
    this.closed = true;
  }

  private title(): string {
    if (this.rows.length === 1) return `Running combination ${this.rows[0].id}`;
    const pace = this.jobs === 1 ? 'one after another' : `${String(this.jobs)} at once`;
    return `Running ${String(this.rows.length)} combinations, ${pace}`;
  }

  private end(row: Row, status: 'ok' | 'failed'): number {
    const { step } = row;
    if (step === undefined) return 0;
    const ms = this.clock.now() - step.startedAt;
    const { label } = step;
    if (this.closed) return ms;
    row.step = undefined;
    const mark = status === 'ok' ? '✓' : '✗';
    this.finish(row, label, `${mark} ${label.title}  ${formatDuration(ms)}`, status);
    if (status === 'ok') {
      this.draw();
      return ms;
    }
    this.settle(row, 'failed');
    const at = `step ${String(label.index)}/${String(label.total)}, stage ${label.stage}`;
    this.draw([
      [['■', this.paint.red], [`  Combination ${row.id} failed at ${at} (${formatDuration(ms)})`]],
      [[BAR, this.paint.gray], [`  ${label.title}`]],
    ]);
    return ms;
  }

  private finish(
    row: Row,
    label: StepLabel,
    text: string,
    status: 'ok' | 'failed' | 'skipped',
  ): void {
    const stage = row.stages.get(label.stage) ?? { done: 0, passed: 0, failed: false };
    row.stages.set(label.stage, {
      done: stage.done + 1,
      passed: stage.passed + (status === 'ok' ? 1 : 0),
      failed: stage.failed || status === 'failed',
    });
    row.done += 1;
    row.finished.push(text);
    if (row.done === this.steps.length && status !== 'failed') this.settle(row, 'passed');
  }

  private settle(row: Row, state: 'passed' | 'failed' | 'stopped'): void {
    row.state = state;
    row.ms = this.clock.now() - row.startedAt;
  }

  private chip(row: Row, stage: string): Segment {
    const { cyan, dim, green, red } = this.paint;
    const count = row.stages.get(stage);
    if (count?.failed === true) return [`${stage} ✗`, red];
    if (count?.done === this.stages.get(stage)) {
      return count?.passed === 0 ? [`${stage} –`, dim] : [`${stage} ✓`, green];
    }
    const current = row.step?.label.stage === stage || count !== undefined;
    return current ? [`${stage} •`, cyan] : [`${stage} ·`, dim];
  }

  private icon(row: Row): Segment {
    const { dim, green, magenta, red, yellow } = this.paint;
    switch (row.state) {
      case 'waiting':
        return ['○', dim];
      case 'running':
        return [FRAMES[this.frame % FRAMES.length] ?? '', magenta];
      case 'passed':
        return ['◇', green];
      case 'failed':
        return ['■', red];
      case 'stopped':
        return ['■', yellow];
    }
  }

  private time(row: Row): string {
    if (row.state === 'waiting') return 'waiting';
    if (row.state === 'running') return formatDuration(this.clock.now() - row.startedAt);
    return formatDuration(row.ms);
  }

  /** `│  ◐ 1  new project    A ✓  B •  C ·  D ·  17/28    3m37s` */
  private rowLine(row: Row, width: number): Line {
    const { dim, gray } = this.paint;
    const start: Line = [[BAR, gray], ['  '], this.icon(row), [` ${row.id}  `]];
    const total = String(this.steps.length);
    const rest: Line = [
      ...[...this.stages.keys()].flatMap((stage): Segment[] => [['  '], this.chip(row, stage)]),
      [`  ${String(row.done).padStart(total.length)}/${total}`],
      [`  ${this.time(row).padStart(7)}`, row.state === 'waiting' ? dim : undefined],
    ];
    const longest = Math.max(...this.rows.map(({ name }) => name.length));
    const room = Math.max(MIN_NAME_WIDTH, width - widthOf(start) - widthOf(rest));
    const nameWidth = Math.min(longest, room);
    const name = cut(row.name, nameWidth).padEnd(nameWidth);
    return [...start, [name, row.state === 'waiting' ? dim : undefined], ...rest];
  }

  /** The running step of a row, below its last finished ones. */
  private stepLines(row: Row, recent: number, width: number): Line[] {
    const { dim, gray } = this.paint;
    if (row.state !== 'running') return [];
    const indent: Line = [[BAR, gray], ['       ']];
    const room = width - widthOf(indent);
    const lines = (recent > 0 ? row.finished.slice(-recent) : []).map((text): Line => [
      ...indent,
      [cut(text, room), dim],
    ]);
    if (row.step !== undefined) {
      const time = `  ${formatDuration(this.clock.now() - row.step.startedAt)}`;
      lines.push([...indent, [cut(row.step.label.title, room - time.length)], [time, dim]]);
    }
    return lines;
  }

  private meterLine(): Line {
    const { dim, gray, green } = this.paint;
    const total = this.rows.length * this.steps.length;
    const done = this.rows.reduce((sum, row) => sum + row.done, 0);
    const filled = Math.floor((done / total) * METER_WIDTH);
    const elapsed = formatDuration(this.clock.now() - this.startedAt);
    return [
      [BAR, gray],
      ['  '],
      ['━'.repeat(filled), green],
      ['─'.repeat(METER_WIDTH - filled), dim],
      [`  ${String(done)}/${String(total)} steps  ${elapsed}`],
    ];
  }

  private lines(width: number, height: number): Line[] {
    const board = (recent: number): Line[] => [
      ...this.rows.flatMap((row) => [
        this.rowLine(row, width),
        ...this.stepLines(row, recent, width),
      ]),
      [[BAR, this.paint.gray]],
      this.meterLine(),
    ];
    // Lines above the top of the screen cannot be redrawn: a low terminal shows fewer steps.
    for (let recent = RECENT_STEPS[this.jobs] ?? 0; recent > 0; recent -= 1) {
      const lines = board(recent);
      if (lines.length <= height) return lines;
    }
    return board(0).slice(-height);
  }

  /** Writes `above` over the board, to stay, and the board again below it. */
  private draw(above: readonly Line[] = []): void {
    if (this.closed) return;
    const columns = Math.max(this.out.columns, 1);
    const width = columns - 1;
    const up = this.drawn.reduce(
      (sum, length) => sum + Math.max(1, Math.ceil(length / columns)),
      0,
    );
    const lines = this.lines(width, Math.max(this.out.rows - 1, 1)).map((line) =>
      clip(line, width),
    );
    // Overwritten line by line and only then cleared below: erasing it all first would flicker.
    const text = [...above, ...lines].map((line) => `${painted(line)}${ESC}[K\n`).join('');
    this.out.write(`${up === 0 ? '' : `${ESC}[${String(up)}A`}\r${text}${ESC}[J`);
    this.drawn = lines.map(widthOf);
  }
}
