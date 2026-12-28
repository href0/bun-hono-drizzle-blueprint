import { imagesBusy, uploadIncomplete } from './upload-errors';

/** An image takes about 10 bytes per pixel while it is written anew: the memory allows few at once. */
const MAX_AT_ONCE = 2;

/** The largest images take about a second each, so the last in line waits some ten seconds. */
const MAX_WAITING = 20;

/** By then a few of the images in line are done. */
const RETRY_AFTER_SECONDS = 5;

/**
 * Lets a few images be processed at once and the next ones wait in line. A line that is full
 * answers 503 at once, and who has gone away gives up the place: an image nobody waits for would
 * hold up the others.
 */
export class ImageQueue {
  private running = 0;
  private readonly line: (() => void)[] = [];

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
    if (signal?.aborted) throw uploadIncomplete();
    if (this.running < MAX_AT_ONCE) {
      this.running += 1;
      return;
    }
    if (this.line.length >= MAX_WAITING) throw imagesBusy(RETRY_AFTER_SECONDS);

    await new Promise<void>((resolve, reject) => {
      const start = (): void => {
        signal?.removeEventListener('abort', leave);
        resolve();
      };
      const leave = (): void => {
        this.line.splice(this.line.indexOf(start), 1);
        reject(uploadIncomplete());
      };
      this.line.push(start);
      signal?.addEventListener('abort', leave, { once: true });
    });
  }
}

/** The one line of this server. */
export const imageQueue = new ImageQueue();
