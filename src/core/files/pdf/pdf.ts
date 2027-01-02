import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestError } from '../../errors';
import { logger } from '../../logger';
import type { Disposition, Download } from '../../response/download-response';
import { FILE_ERRORS } from '../files.errors';
import { FILE_MESSAGES } from '../files.messages';
import { jobsBusy } from '../job/job-errors';
import { JobFailure, jobRunner, type JobRunner } from '../job/job-runner';
import { PDF_CHUNK_BYTES, type PdfDefinition, type WritePdfMessage } from './write-pdf-job';

export const PDF_CONTENT_TYPE = 'application/pdf';

/** The largest PDF a job may send by default: far more than a document of a few hundred pages. */
export const DEFAULT_MAX_PDF_BYTES = 20 * 1024 * 1024;

/** A server that stops restarts within seconds, behind a load balancer sooner. */
const STOPPED_RETRY_AFTER_SECONDS = 5;

/** One piece of the PDF as a line of JSON: base64 of `PDF_CHUNK_BYTES`, its quotes and key. */
const MAX_LINE_BYTES = Math.ceil(PDF_CHUNK_BYTES / 3) * 4 + 64;

export interface PdfOptions {
  /** Without its ending: `.pdf` is added. */
  name: string;
  /** `inline` lets a browser show it; default `attachment`. */
  disposition?: Disposition;
  /** The request it answers: a client that goes away ends the job. */
  request?: Request;
  /** What the PDF may take at most; default 20 MB. */
  maxBytes?: number;
}

const pdfTooLarge = (): BadRequestError =>
  new BadRequestError(FILE_MESSAGES.PDF_TOO_LARGE, { code: FILE_ERRORS.FILE_PDF_TOO_LARGE });

const failureOf = (failure: JobFailure): Error => {
  switch (failure.reason) {
    case 'memory':
    case 'time':
    case 'output':
      return pdfTooLarge();
    case 'abandoned':
      return new BadRequestError(FILE_MESSAGES.CLIENT_GONE, { code: FILE_ERRORS.FILE_CLIENT_GONE });
    case 'stopped':
      // The server is going away: another one, or this one started again, takes it.
      return jobsBusy(STOPPED_RETRY_AFTER_SECONDS);
    case 'crashed':
      return failure;
  }
};

/**
 * A PDF made from `definition` (D137), for a `DownloadResponse`: a job in its own process lays it
 * out with `pdfmake` (D136), so the server is not held by it. Made whole before the answer starts,
 * so a failure is still an answer of its own: the 503 of a full line (`ERR_FILE_JOBS_BUSY`), a 400
 * for a PDF beyond the limits of a job (`ERR_FILE_PDF_TOO_LARGE`), and a 500 for a definition
 * that points to a file or an address, or that pdfmake refuses (a mistake of the code, logged).
 * A route that calls it from a `GET` lifts Bun's idle limit while it waits (`withoutIdleLimit()`).
 */
export const pdfDownload = async (
  definition: PdfDefinition,
  { name, disposition = 'attachment', request, maxBytes = DEFAULT_MAX_PDF_BYTES }: PdfOptions,
  runner: JobRunner = jobRunner,
): Promise<Download> => {
  const pieces: Uint8Array[] = [];
  let bytes = 0;
  let outcome: WritePdfMessage | undefined;
  // The job reads what the server wrote for it: a folder of the server's own, closed to others.
  const folder = mkdtempSync(join(tmpdir(), 'pdf-'));
  try {
    const definitionPath = join(folder, 'definition.json');
    await Bun.write(definitionPath, JSON.stringify(definition), { mode: 0o600 });
    await runner.run({
      job: 'write-pdf',
      args: [definitionPath],
      // The base64 of `maxBytes`, the JSON around each piece, and the last line.
      maxOutputBytes:
        Math.ceil(maxBytes / 3) * 4 +
        Math.ceil(maxBytes / PDF_CHUNK_BYTES + 1) * 32 +
        MAX_LINE_BYTES,
      maxLineBytes: MAX_LINE_BYTES,
      signal: request?.signal,
      onMessage: (message) => {
        const sent = message as WritePdfMessage;
        if ('chunk' in sent) {
          const piece = Uint8Array.fromBase64(sent.chunk);
          bytes += piece.length;
          // The limit of the runner is one piece wider: this one is exact, and ends the job.
          if (bytes > maxBytes) throw pdfTooLarge();
          pieces.push(piece);
        } else outcome = sent;
      },
    });
  } catch (err: unknown) {
    throw err instanceof JobFailure ? failureOf(err) : err;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }

  if (outcome === undefined || !('end' in outcome || 'refused' in outcome)) {
    // Ended well but said nothing of its end: pieces may be missing.
    logger.error({ job: 'write-pdf' }, 'Job ended without its last message');
    throw new JobFailure('crashed');
  }
  if ('refused' in outcome) {
    logger.error(
      { job: 'write-pdf', refused: outcome.refused, detail: outcome.detail },
      outcome.refused === 'resource'
        ? 'PDF definition points to a file or an address: refused'
        : 'PDF definition refused by pdfmake',
    );
    throw new Error(`The PDF definition was refused (${outcome.refused})`);
  }

  const pdf = new Blob(pieces as BlobPart[]);
  return {
    contentType: PDF_CONTENT_TYPE,
    fileName: `${name}.pdf`,
    disposition,
    stream: () => pdf.stream(),
  };
};
