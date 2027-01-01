export interface WorkQueueLimits {
  /** Worked on at the same time. */
  atOnce: number;
  /** Waiting behind them; the next one is refused with `busy()`. */
  waiting: number;
  /** Thrown to the one that finds the line full: a 503 with `Retry-After`. */
  busy: () => Error;
  /** Thrown to the one whose signal aborts while it waits. */
  left: () => Error;
}

/**
 * Lets a few pieces of work run at once and the next ones wait in line. A line that is full
 * refuses at once, and who has gone away gives up the place: work nobody waits for would hold up
 * the others. The line is one for the server, not one per user.
 */
export class WorkQueue {
  private running = 0;
  private readonly line: (() => void)[] = [];

  constructor(private readonly limits: WorkQueueLimits) {}

  async run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.turn(signal);
    try {
      return await work();
    } finally {
      // The place goes to the next in line, or is free again.
      const next = this.line.shift();
      if (next === undefined) this.running -= 1;
      else next();
    }
  }

  private async turn(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw this.limits.left();
    if (this.running < this.limits.atOnce) {
      this.running += 1;
      return;
    }
    if (this.line.length >= this.limits.waiting) throw this.limits.busy();

    await new Promise<void>((resolve, reject) => {
      const start = (): void => {
        signal?.removeEventListener('abort', leave);
        resolve();
      };
      const leave = (): void => {
        this.line.splice(this.line.indexOf(start), 1);
        reject(this.limits.left());
      };
      this.line.push(start);
      signal?.addEventListener('abort', leave, { once: true });
    });
  }
}
