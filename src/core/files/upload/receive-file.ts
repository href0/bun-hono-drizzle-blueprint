import { open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from '../../errors';
import { detectFileType, FILE_TYPES } from './file-type';
import { rewriteImage } from './rewrite-image';
import { importNotWorkbook, typeUnsupported, uploadIncomplete } from './upload-errors';

/** An upload that was read completely and is what `contentType` says. */
export interface ReceivedFile {
  /** A temporary local file, gone when the work with it ends. */
  path: string;
  contentType: string;
  sizeBytes: number;
  /** Of the content at `path`, in lowercase hex. */
  sha256: string;
}

type Digest = Pick<ReceivedFile, 'sizeBytes' | 'sha256'>;

/** The next piece of the body; a client that went away is not an error of the server. */
const nextPiece = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<Uint8Array | undefined> => {
  try {
    const { done, value } = await reader.read();
    return done ? undefined : value;
  } catch (err: unknown) {
    // The limit of the route (413) speaks for itself.
    if (err instanceof ApiError) throw err;
    throw uploadIncomplete();
  }
};

/** Writes the body to `path` piece by piece: the size of a file never becomes memory. */
const writeBody = async (body: ReadableStream<Uint8Array>, path: string): Promise<Digest> => {
  const hash = new Bun.CryptoHasher('sha256');
  let sizeBytes = 0;
  const reader = body.getReader();
  // Nobody else may read it, and an existing file is never written to.
  const file = await open(path, 'wx', 0o600);
  try {
    for (;;) {
      const piece = await nextPiece(reader);
      if (piece === undefined) break;
      hash.update(piece);
      sizeBytes += piece.byteLength;
      await file.writeFile(piece);
    }
  } finally {
    await file.close();
    reader.releaseLock();
  }
  return { sizeBytes, sha256: hash.digest('hex') };
};

const digestOf = async (path: string): Promise<Digest> => {
  const hash = new Bun.CryptoHasher('sha256');
  let sizeBytes = 0;
  for await (const piece of Bun.file(path).stream()) {
    hash.update(piece);
    sizeBytes += piece.byteLength;
  }
  return { sizeBytes, sha256: hash.digest('hex') };
};

export interface ReceiveOptions {
  maxImagePixels: number;
  /** Of the request: an image whose client has gone away gives up its place in line. */
  signal?: AbortSignal;
}

/**
 * Receives an upload and runs `work` with it (D130, D133): the body goes to a temporary file, its
 * type is read from the content, an image is written anew. Nothing of it stays on this machine
 * afterwards, however it ends: `work` stores what should be kept.
 */
export const withReceivedFile = async <T>(
  body: ReadableStream<Uint8Array> | null,
  { maxImagePixels, signal }: ReceiveOptions,
  work: (file: ReceivedFile) => Promise<T>,
): Promise<T> => {
  if (body === null) throw typeUnsupported();
  const sent = join(tmpdir(), `upload-${crypto.randomUUID()}`);
  const rewritten = `${sent}-image`;
  try {
    const digest = await writeBody(body, sent);
    const type = await detectFileType(sent);
    if (type === undefined) throw typeUnsupported();

    const contentType = FILE_TYPES[type];
    if (type === 'pdf' || type === 'xlsx')
      return await work({ path: sent, contentType, ...digest });

    await rewriteImage(sent, rewritten, type, { maxPixels: maxImagePixels, signal });
    return await work({ path: rewritten, contentType, ...(await digestOf(rewritten)) });
  } finally {
    await Promise.all([rm(sent, { force: true }), rm(rewritten, { force: true })]);
  }
};

/**
 * Receives a workbook to import and runs `work` with the path of its temporary file: the body is
 * read like an upload (D130), and anything but an XLSX by its content is a 400. Nothing of it stays
 * on this machine afterwards; it is never stored.
 */
export const withReceivedWorkbook = async <T>(
  body: ReadableStream<Uint8Array> | null,
  work: (path: string) => Promise<T>,
): Promise<T> => {
  if (body === null) throw importNotWorkbook();
  const sent = join(tmpdir(), `upload-${crypto.randomUUID()}`);
  try {
    await writeBody(body, sent);
    if ((await detectFileType(sent)) !== 'xlsx') throw importNotWorkbook();
    return await work(sent);
  } finally {
    await rm(sent, { force: true });
  }
};
