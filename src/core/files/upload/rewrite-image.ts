import { open } from 'node:fs/promises';
import type { FileType } from './file-type';
import { imageQueue } from './image-queue';
import { imageTooLarge, typeUnsupported } from './upload-errors';

export type ImageType = Extract<FileType, 'jpeg' | 'png' | 'webp'>;

/** Not visibly different from the original, at a similar size. */
const QUALITY = 90;

const encoded = (image: Bun.Image, type: ImageType): Bun.Image => {
  switch (type) {
    case 'jpeg':
      return image.jpeg({ quality: QUALITY });
    case 'png':
      return image.png();
    case 'webp':
      return image.webp({ quality: QUALITY });
  }
};

/**
 * Reads the image at `source` and writes its pixels to `target`, a new file of the same type
 * (D133): what else was in it is gone, such as the place a photo was taken, a comment, or
 * something appended to it. Only the colour profile is copied, as it is: without it the colours
 * would change. What Bun reads decides the rest: a JPEG is turned the way its metadata said, a PNG
 * or WebP is not; of an animated PNG the first frame stays, an animated WebP is refused. Runs
 * outside the event loop, when it is this image's turn (`ImageQueue`).
 */
export const rewriteImage = (
  source: string,
  target: string,
  type: ImageType,
  { maxPixels, signal }: { maxPixels: number; signal?: AbortSignal },
): Promise<void> =>
  imageQueue.run(async () => {
    // Made first: Bun would make it readable for every user of the machine, and keeps the mode.
    await (await open(target, 'wx', 0o600)).close();
    try {
      await encoded(new Bun.Image(source, { maxPixels }), type).write(Bun.file(target));
    } catch (err: unknown) {
      // `Bun.Image.ErrorCode`, without the prefix that would read like a code of ours.
      switch ((err as { code?: string }).code?.replace(/^ERR_IMAGE_/, '')) {
        case 'TOO_MANY_PIXELS':
          throw imageTooLarge();
        case 'DECODE_FAILED':
        case 'UNKNOWN_FORMAT':
        case 'FORMAT_UNSUPPORTED':
          throw typeUnsupported();
        default:
          throw err;
      }
    }
  }, signal);
