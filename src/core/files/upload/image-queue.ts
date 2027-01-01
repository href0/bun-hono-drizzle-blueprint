import { WorkQueue } from '../work-queue';
import { imagesBusy, uploadIncomplete } from './upload-errors';

/** An image takes about 10 bytes per pixel while it is written anew: the memory allows few at once. */
const MAX_AT_ONCE = 2;

/** The largest images take about a second each, so the last in line waits some ten seconds. */
const MAX_WAITING = 20;

/** By then a few of the images in line are done. */
const RETRY_AFTER_SECONDS = 5;

/**
 * Lets two images be processed at once and twenty wait in line; the next one is a 503 at once,
 * and an image whose client has gone away gives up its place.
 */
export class ImageQueue extends WorkQueue {
  constructor() {
    super({
      atOnce: MAX_AT_ONCE,
      waiting: MAX_WAITING,
      busy: () => imagesBusy(RETRY_AFTER_SECONDS),
      left: uploadIncomplete,
    });
  }
}

/** The one line of this server. */
export const imageQueue = new ImageQueue();
