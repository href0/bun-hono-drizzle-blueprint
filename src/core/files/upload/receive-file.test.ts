import { describe, expect, it } from 'bun:test';
import { existsSync, statSync } from 'node:fs';
import {
  animatedPng,
  animatedWebp,
  GPS_MARK,
  inPieces,
  sampleJpeg,
  samplePdf,
  samplePng,
  sampleWebp,
  sampleZip,
  webpWithPhotoMetadata,
  withColourProfile,
  withPhotoMetadata,
  WORKBOOK_PARTS,
} from '../../../../test/helpers/sample-files';
import { ownUploadFolder } from '../../../../test/helpers/upload-folder';
import { PayloadTooLargeError } from '../../errors';
import { imageQueue } from './image-queue';
import { withReceivedFile, withReceivedWorkbook, type ReceivedFile } from './receive-file';

const LIMITS = { maxImagePixels: 10_000 };
const sha256 = (content: Uint8Array): string =>
  new Bun.CryptoHasher('sha256').update(content).digest('hex');
const leftovers = ownUploadFolder();

const errorOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

/** What the work got, with the content it could read. */
const receive = (content: Uint8Array): Promise<ReceivedFile & { content: Buffer }> =>
  withReceivedFile(inPieces(content, 1000), LIMITS, async (file) => ({
    ...file,
    content: Buffer.from(await Bun.file(file.path).arrayBuffer()),
  }));

describe('withReceivedFile (D130, D133)', () => {
  it.each([
    ['a PDF', samplePdf(5000), 'application/pdf'],
    [
      'a workbook',
      sampleZip(WORKBOOK_PARTS),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ],
  ])('hands over %s unchanged, with its size and checksum', async (_title, content, type) => {
    const received = await receive(content);
    expect(received).toMatchObject({
      contentType: type,
      sizeBytes: content.length,
      sha256: sha256(content),
    });
    expect(received.content.equals(content)).toBe(true);
    expect(existsSync(received.path)).toBe(false);
  });

  it('writes a photo anew: turned as it should be shown, without its place or appended data', async () => {
    const photo = withPhotoMetadata(await sampleJpeg(40, 20));
    const sent = Buffer.concat([photo, Buffer.from('<script>alert(1)</script>')]);
    expect(sent.includes(GPS_MARK)).toBe(true);

    const received = await receive(sent);
    expect(received.contentType).toBe('image/jpeg');
    for (const gone of [GPS_MARK, 'Exif', '<script>']) {
      expect(received.content.includes(gone)).toBe(false);
    }
    expect(await new Bun.Image(received.content).metadata()).toEqual({
      width: 20,
      height: 40,
      format: 'jpeg',
    });
    // Of the file that is kept, not of the one that was sent.
    expect(received).toMatchObject({
      sizeBytes: received.content.length,
      sha256: sha256(received.content),
    });
  });

  it('keeps PNG and WebP in their own type', async () => {
    expect((await receive(samplePng(8, 8))).contentType).toBe('image/png');
    expect((await receive(await sampleWebp(8, 8))).contentType).toBe('image/webp');
  });

  it('turns no WebP, but its metadata is gone all the same', async () => {
    const sent = await webpWithPhotoMetadata(40, 20);
    expect(sent.includes(GPS_MARK)).toBe(true);
    const { content } = await receive(sent);
    expect(content.includes(GPS_MARK)).toBe(false);
    expect(await new Bun.Image(content).metadata()).toMatchObject({ width: 40, height: 20 });
  });

  it('copies the colour profile as it was sent: the one thing kept beside the pixels', async () => {
    const sent = withColourProfile(await sampleJpeg(8, 8), 'any bytes at all');
    expect((await receive(sent)).content.includes('any bytes at all')).toBe(true);
  });

  it('keeps the first frame of an animated PNG, and refuses an animated WebP', async () => {
    const first = await receive(animatedPng(8, 8));
    expect(first.content.equals((await receive(samplePng(8, 8))).content)).toBe(true);
    expect(await errorOf(receive(await animatedWebp(8, 8)))).toMatchObject({
      statusCode: 400,
      errorCode: 'ERR_FILE_TYPE_UNSUPPORTED',
    });
  });

  it('nobody else on the machine may read a temporary file, as sent or written anew', async () => {
    for (const content of [samplePdf(), samplePng(8, 8)]) {
      const mode = await withReceivedFile(inPieces(content), LIMITS, ({ path }) =>
        Promise.resolve(statSync(path).mode & 0o777),
      );
      expect(mode).toBe(0o600);
    }
  });

  it('refuses what is not accepted, an image that cannot be read, and one with too many pixels', async () => {
    const jpeg = await sampleJpeg(40, 20);
    const refusals: [Uint8Array | null, string][] = [
      [null, 'ERR_FILE_TYPE_UNSUPPORTED'],
      [new Uint8Array(), 'ERR_FILE_TYPE_UNSUPPORTED'],
      [Buffer.from('<html>'), 'ERR_FILE_TYPE_UNSUPPORTED'],
      [jpeg.subarray(0, 100), 'ERR_FILE_TYPE_UNSUPPORTED'],
      [samplePng(101, 100), 'ERR_FILE_IMAGE_TOO_LARGE'],
    ];
    for (const [content, errorCode] of refusals) {
      let worked = false;
      const error = await errorOf(
        withReceivedFile(content && inPieces(content), LIMITS, () => {
          worked = true;
          return Promise.resolve();
        }),
      );
      expect(error).toMatchObject({ statusCode: 400, errorCode });
      expect(worked).toBe(false);
    }
  });

  it('a body that breaks off is a 400, one over its limit keeps its 413', async () => {
    const failing = (reason: Error): ReadableStream<Uint8Array> => {
      let sent = false;
      return new ReadableStream({
        pull(controller): void {
          if (sent) controller.error(reason);
          else controller.enqueue(samplePdf());
          sent = true;
        },
      });
    };
    const work = (): Promise<void> => Promise.resolve();
    expect(
      await errorOf(withReceivedFile(failing(new Error('closed')), LIMITS, work)),
    ).toMatchObject({ statusCode: 400, errorCode: 'ERR_FILE_UPLOAD_INCOMPLETE' });
    expect(
      await errorOf(withReceivedFile(failing(new PayloadTooLargeError()), LIMITS, work)),
    ).toMatchObject({ statusCode: 413 });
  });

  it('leaves no temporary file, also when the work fails', async () => {
    const failure = new Error('storage down');
    let during = 0;
    const failed = withReceivedFile(inPieces(samplePng(8, 8)), LIMITS, () => {
      during = leftovers().length;
      return Promise.reject(failure);
    });
    expect(await errorOf(failed)).toBe(failure);
    await errorOf(receive(Buffer.from('<html>')));
    // As sent and written anew: the folder that is looked at is the one that is used.
    expect(during).toBe(2);
    expect(leftovers()).toEqual([]);
  });

  it('an image waits for its turn, and gives it up when its client leaves; a PDF never waits', async () => {
    const gate = Promise.withResolvers<undefined>();
    const busy = [1, 2].map(() => imageQueue.run(() => gate.promise));
    const client = new AbortController();
    let stored = 0;
    const store = (): Promise<number> => Promise.resolve((stored += 1));
    const send = (content: Uint8Array): Promise<number> =>
      withReceivedFile(inPieces(content), { ...LIMITS, signal: client.signal }, store);

    try {
      const image = errorOf(send(samplePng(8, 8)));
      await send(samplePdf());
      await Bun.sleep(50);
      expect(stored).toBe(1);

      client.abort();
      expect(await image).toMatchObject({ errorCode: 'ERR_FILE_UPLOAD_INCOMPLETE' });
    } finally {
      // Or every image test after this one waits for good.
      gate.resolve(undefined);
      await Promise.all(busy);
    }
    expect(stored).toBe(1);
    expect(leftovers()).toEqual([]);
  });

  it('many images at once all arrive, and a broken one holds up nobody', async () => {
    const png = samplePng(50, 50);
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        receive(index % 3 === 0 ? png.subarray(0, 60) : png).then(
          () => 'stored',
          () => 'refused',
        ),
      ),
    );
    expect(results.filter((result) => result === 'stored')).toHaveLength(8);
    expect((await receive(png)).contentType).toBe('image/png');
  });
});

describe('withReceivedWorkbook (D130, D136)', () => {
  it('hands over the temporary path of a workbook, and removes it afterwards', async () => {
    const content = sampleZip(WORKBOOK_PARTS);
    let seen = '';
    const size = await withReceivedWorkbook(inPieces(content, 100), async (path) => {
      seen = path;
      return (await Bun.file(path).bytes()).length;
    });
    expect(size).toBe(content.length);
    expect(existsSync(seen)).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('anything but a workbook by its content is a 400, and leaves nothing', async () => {
    for (const content of [samplePng(8, 8), samplePdf(), sampleZip(['a.txt'])]) {
      const refused = await errorOf(
        withReceivedWorkbook(inPieces(content), () => Promise.resolve('read')),
      );
      expect(refused).toMatchObject({ statusCode: 400, errorCode: 'ERR_FILE_IMPORT_NOT_WORKBOOK' });
    }
    expect(await errorOf(withReceivedWorkbook(null, () => Promise.resolve('read')))).toMatchObject({
      errorCode: 'ERR_FILE_IMPORT_NOT_WORKBOOK',
    });
    expect(leftovers()).toEqual([]);
  });
});
