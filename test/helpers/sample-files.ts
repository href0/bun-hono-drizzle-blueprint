/** Small real files for the tests of uploads: made here, so that no binary lives in the repository. */
import { deflateSync } from 'node:zlib';

const pngChunk = (type: string, data: Uint8Array): Buffer => {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'latin1');
  chunk.set(data, 8);
  chunk.writeUInt32BE(Bun.hash.crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
};

const png = (width: number, height: number, chunks: readonly Buffer[]): Buffer => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    pngChunk('IHDR', header),
    ...chunks,
    pngChunk('IEND', new Uint8Array()),
  ]);
};

/** Every row starts with its filter, 0 = none; `shade` 0 is black, 255 white. */
const pixels = (width: number, height: number, shade: number): Buffer => {
  const row = Buffer.alloc(width * 3 + 1, shade);
  row[0] = 0;
  return deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
};

/** A black PNG of this size. */
export const samplePng = (width: number, height: number): Buffer =>
  png(width, height, [pngChunk('IDAT', pixels(width, height, 0))]);

/** Two frames: the black one of `samplePng()`, then a white one. */
export const animatedPng = (width: number, height: number): Buffer => {
  const frame = (sequence: number): Buffer => {
    const control = Buffer.alloc(26);
    control.writeUInt32BE(sequence, 0);
    control.writeUInt32BE(width, 4);
    control.writeUInt32BE(height, 8);
    control.writeUInt16BE(1, 20);
    control.writeUInt16BE(10, 22);
    return pngChunk('fcTL', control);
  };
  return png(width, height, [
    pngChunk('acTL', Buffer.from('0000000200000000', 'hex')),
    frame(0),
    pngChunk('IDAT', pixels(width, height, 0)),
    frame(1),
    pngChunk('fdAT', Buffer.concat([Buffer.from('00000002', 'hex'), pixels(width, height, 255)])),
  ]);
};

export const sampleJpeg = async (width: number, height: number): Promise<Buffer> =>
  Buffer.from(await new Bun.Image(samplePng(width, height)).jpeg().bytes());

export const sampleWebp = async (width: number, height: number): Promise<Buffer> =>
  Buffer.from(await new Bun.Image(samplePng(width, height)).webp().bytes());

const webpChunk = (type: string, data: Uint8Array): Buffer => {
  const chunk = Buffer.alloc(8 + data.length + (data.length % 2));
  chunk.write(type, 0, 'latin1');
  chunk.writeUInt32LE(data.length, 4);
  chunk.set(data, 8);
  return chunk;
};

/** A WebP in the extended form: `parts` places the frame of `sampleWebp()` in it. */
const extendedWebp = async (
  width: number,
  height: number,
  flags: number,
  parts: (frame: Buffer, size: Buffer) => readonly Buffer[],
): Promise<Buffer> => {
  const size = Buffer.alloc(6);
  size.writeUIntLE(width - 1, 0, 3);
  size.writeUIntLE(height - 1, 3, 3);
  const frame = (await sampleWebp(width, height)).subarray(12);
  const content = Buffer.concat([
    Buffer.from('WEBP', 'latin1'),
    webpChunk('VP8X', Buffer.concat([Buffer.from([flags, 0, 0, 0]), size])),
    ...parts(frame, size),
  ]);
  return webpChunk('RIFF', content);
};

/** Two frames, both black. */
export const animatedWebp = (width: number, height: number): Promise<Buffer> =>
  extendedWebp(width, height, 0x02, (frame, size) => {
    const shown = webpChunk('ANMF', Buffer.concat([Buffer.alloc(6), size, Buffer.alloc(4), frame]));
    return [webpChunk('ANIM', Buffer.alloc(6)), shown, shown];
  });

/** What a phone writes into a photo: here in the place of real coordinates. */
export const GPS_MARK = 'GPS 6.2088S 106.8456E';

/** The EXIF of a phone held upright: turned (orientation 6), and with its place. */
const PHOTO_EXIF = Buffer.concat([
  // Big-endian, one entry: orientation (0x0112), a SHORT, 6. No further entries.
  Buffer.from('4d4d002a00000008' + '0001' + '0112' + '0003' + '00000001' + '00060000', 'hex'),
  Buffer.from('00000000', 'hex'),
  Buffer.from(GPS_MARK, 'latin1'),
]);

const withSegment = (jpeg: Buffer, marker: number, name: string, data: Uint8Array): Buffer => {
  const content = Buffer.concat([Buffer.from(name, 'latin1'), data]);
  const segment = Buffer.alloc(4);
  segment.writeUInt16BE(marker, 0);
  segment.writeUInt16BE(content.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), segment, content, jpeg.subarray(2)]);
};

/** `jpeg` as a phone held upright saves it. */
export const withPhotoMetadata = (jpeg: Buffer): Buffer =>
  withSegment(jpeg, 0xffe1, 'Exif\0\0', PHOTO_EXIF);

/** The same metadata in a WebP. */
export const webpWithPhotoMetadata = (width: number, height: number): Promise<Buffer> =>
  extendedWebp(width, height, 0x08, (frame) => [frame, webpChunk('EXIF', PHOTO_EXIF)]);

export const withColourProfile = (jpeg: Buffer, profile: string): Buffer =>
  withSegment(jpeg, 0xffe2, 'ICC_PROFILE\0\x01\x01', Buffer.from(profile, 'latin1'));

/** A ZIP archive with these entries, each empty: only its list matters to the tests. */
export const sampleZip = (names: readonly string[], comment = ''): Buffer => {
  const locals: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const name of names) {
    const local = Buffer.alloc(30 + name.length);
    local.write('PK\x03\x04', 0, 'latin1');
    local.writeUInt16LE(name.length, 26);
    local.write(name, 30, 'latin1');
    const entry = Buffer.alloc(46 + name.length);
    entry.write('PK\x01\x02', 0, 'latin1');
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    entry.write(name, 46, 'latin1');
    locals.push(local);
    list.push(entry);
    offset += local.length;
  }
  const listed = Buffer.concat(list);
  const end = Buffer.alloc(22 + comment.length);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(listed.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  end.write(comment, 22, 'latin1');
  return Buffer.concat([...locals, listed, end]);
};

export const WORKBOOK_PARTS = [
  '[Content_Types].xml',
  'xl/workbook.xml',
  'xl/worksheets/sheet1.xml',
];

export const samplePdf = (size = 200): Buffer =>
  Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(size, '% filler\n')]);

/** The content in pieces, without a declared length. */
export const inPieces = (content: Uint8Array, size = 64 * 1024): ReadableStream<Uint8Array> => {
  let at = 0;
  return new ReadableStream({
    pull(controller): void {
      if (at >= content.length) {
        controller.close();
        return;
      }
      controller.enqueue(content.slice(at, at + size));
      at += size;
    },
  });
};
