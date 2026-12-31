import { open, type FileHandle } from 'node:fs/promises';

/** What an upload may be (D133). Known by its content, never by its name or `Content-Type`. */
export const FILE_TYPES = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

export type FileType = keyof typeof FILE_TYPES;

/** The endings a file of each type may have; the first is added to a name that has none of them. */
const ENDINGS = new Map<string, readonly [string, ...string[]]>(
  Object.entries({
    [FILE_TYPES.jpeg]: ['.jpg', '.jpeg'],
    [FILE_TYPES.png]: ['.png'],
    [FILE_TYPES.webp]: ['.webp'],
    [FILE_TYPES.pdf]: ['.pdf'],
    [FILE_TYPES.xlsx]: ['.xlsx'],
  }),
);

/**
 * The name to save a file under: with an ending that is true. A PDF called `report.html` would be
 * opened as a page once it is on somebody's disk.
 */
export const savedName = (name: string, contentType: string): string => {
  const endings = ENDINGS.get(contentType);
  if (endings === undefined) return name;
  return endings.some((ending) => name.toLowerCase().endsWith(ending)) ? name : name + endings[0];
};

/** What a browser shows without running anything of it; everything else is only ever saved. */
export const SHOWN_TYPES: ReadonlySet<string> = new Set([
  FILE_TYPES.jpeg,
  FILE_TYPES.png,
  FILE_TYPES.webp,
  FILE_TYPES.pdf,
]);

const read = async (file: FileHandle, position: number, length: number): Promise<Buffer> => {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
};

const startsWith = (content: Buffer, bytes: string, at = 0): boolean =>
  content.subarray(at, at + bytes.length).equals(Buffer.from(bytes, 'latin1'));

/** End record of a ZIP archive: 22 bytes, then a comment of at most 65,535. */
const END_RECORD = 22;
const END_SEARCH = END_RECORD + 65_535;
/** Fixed part of one entry in the list of a ZIP archive, before its name. */
const ENTRY = 46;
/** A workbook has a few dozen parts; its list is far below this. */
const MAX_LIST = 1024 * 1024;

/**
 * The names in the list at the end of a ZIP archive, `undefined` when there is none. Only the list
 * is read: nothing is unpacked, so an archive that would fill the memory does no harm here.
 */
const zipEntryNames = async (file: FileHandle, size: number): Promise<string[] | undefined> => {
  const tailLength = Math.min(size, END_SEARCH);
  const tail = await read(file, size - tailLength, tailLength);
  const end = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0 || end + END_RECORD > tail.length) return undefined;

  const listLength = tail.readUInt32LE(end + 12);
  const listStart = tail.readUInt32LE(end + 16);
  if (listLength > MAX_LIST || listStart + listLength > size) return undefined;

  const list = await read(file, listStart, listLength);
  const names: string[] = [];
  let at = 0;
  while (at + ENTRY <= list.length && startsWith(list, 'PK\x01\x02', at)) {
    const nameLength = list.readUInt16LE(at + 28);
    names.push(list.toString('utf8', at + ENTRY, at + ENTRY + nameLength));
    at += ENTRY + nameLength + list.readUInt16LE(at + 30) + list.readUInt16LE(at + 32);
  }
  return names;
};

/** A workbook without macros: other ZIP files (DOCX, XLSM, an archive) are none. */
const isWorkbook = async (file: FileHandle, size: number): Promise<boolean> => {
  const names = await zipEntryNames(file, size);
  return (
    names !== undefined &&
    names.includes('[Content_Types].xml') &&
    names.includes('xl/workbook.xml') &&
    !names.some((name) => name.toLowerCase().endsWith('vbaproject.bin'))
  );
};

/**
 * The type of the local file `path`, or `undefined` for everything that is not accepted. An image
 * is only recognised here; that it can be read is known once `rewriteImage()` has read it.
 */
export const detectFileType = async (path: string): Promise<FileType | undefined> => {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const head = await read(file, 0, 16);
    if (startsWith(head, '\xff\xd8\xff')) return 'jpeg';
    if (startsWith(head, '\x89PNG\r\n\x1a\n')) return 'png';
    if (startsWith(head, 'RIFF') && startsWith(head, 'WEBP', 8)) return 'webp';
    if (startsWith(head, '%PDF-')) return 'pdf';
    if (startsWith(head, 'PK\x03\x04') && (await isWorkbook(file, size))) return 'xlsx';
    return undefined;
  } finally {
    await file.close();
  }
};
