import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pdfText } from '../../../../test/helpers/pdf-text';
import { logger } from '../../logger';
import { DownloadResponse } from '../../response/download-response';
import { JobFailure, JobRunner, type JobLimits, type JobRequest } from '../job/job-runner';
// The public names, as a module of the project imports them (`src/core/files`).
import { PDF_CONTENT_TYPE, pdfDownload, type PdfDefinition } from '..';

const MB = 1024 * 1024;

const LIMITS: JobLimits = {
  concurrency: 2,
  queueLength: 2,
  timeoutMs: 10_000,
  maxMemoryBytes: 512 * MB,
};

const runner = new JobRunner(LIMITS);

/** A table of `rows` rows under its header, numbered at the foot of each page. */
const tableOf = (rows: number): PdfDefinition => ({
  content: {
    table: {
      headerRows: 1,
      body: [
        ['#', 'Description'],
        ...Array.from({ length: rows }, (_, index) => [
          String(index + 1),
          `Row ${String(index + 1)}`,
        ]),
      ],
    },
  },
  footer: { text: 'Page {page} of {pages}', alignment: 'center' },
});

const bytesOf = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> =>
  new Uint8Array(await new Response(stream).arrayBuffer());

/** What the call threw: an `ApiError` has a status and a code. */
const thrownBy = async (
  made: Promise<unknown>,
): Promise<{ statusCode?: number; errorCode?: string; message: string }> => {
  try {
    await made;
  } catch (err: unknown) {
    return err as { statusCode?: number; errorCode?: string; message: string };
  }
  throw new Error('Expected it to throw');
};

/** A runner whose job only sends what the test says, then ends well or with `failure`. */
class ScriptedRunner extends JobRunner {
  constructor(
    private readonly messages: readonly unknown[],
    private readonly failure?: JobFailure,
  ) {
    super(LIMITS);
  }

  override async run({ onMessage }: JobRequest): Promise<void> {
    for (const message of this.messages) onMessage(message);
    if (this.failure !== undefined) throw this.failure;
    return Promise.resolve();
  }
}

describe('pdfDownload (D137)', () => {
  let scratch: string;
  let previousTmp: string | undefined;
  beforeEach(() => {
    // The folder of each PDF is made here, so the test sees that none is left.
    scratch = mkdtempSync(join(tmpdir(), 'pdf-test-'));
    previousTmp = process.env.TMPDIR;
    process.env.TMPDIR = scratch;
  });
  afterEach(() => {
    process.env.TMPDIR = previousTmp;
    if (previousTmp === undefined) delete process.env.TMPDIR;
    expect(readdirSync(scratch)).toEqual([]);
    rmSync(scratch, { recursive: true, force: true });
  });

  it('is a PDF made by a job, with the text of its definition', async () => {
    const download = await pdfDownload(tableOf(80), { name: 'order A-1' }, runner);

    expect(download).toMatchObject({
      contentType: PDF_CONTENT_TYPE,
      fileName: 'order A-1.pdf',
      disposition: 'attachment',
    });
    const pages = await pdfText(await bytesOf(download.stream()));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.at(-1)).toContain(`Page ${String(pages.length)} of ${String(pages.length)}`);
    expect(pages.join('\n')).toContain('Row 80');
  });

  it('is shown by a browser when asked, and sent with the headers of every file', async () => {
    const download = await pdfDownload(
      { content: 'x' },
      { name: 'x', disposition: 'inline' },
      runner,
    );
    const response = new DownloadResponse(download);
    expect(response.disposition).toBe('inline');
    expect(Object.fromEntries(response.headers())).toMatchObject({
      'Content-Type': 'application/pdf',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it('does not hold the server while the PDF is laid out', async () => {
    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 1);
    try {
      const started = performance.now();
      await pdfDownload(tableOf(4000), { name: 'big' }, runner);
      // Long enough to hold the server noticeably, had it been made here (some 0.4 s and more).
      expect(performance.now() - started).toBeGreaterThan(200);
    } finally {
      clearInterval(beat);
    }
    expect(longest).toBeLessThan(50);
  });

  it('is a 500 for a definition that points to a file, logged with what was refused', async () => {
    const error = spyOn(logger, 'error');
    try {
      const thrown = await thrownBy(
        pdfDownload({ content: [{ image: '/etc/hostname' }] }, { name: 'x' }, runner),
      );
      expect(thrown.statusCode).toBeUndefined();
      expect(thrown.message).toContain('refused (resource)');
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          refused: 'resource',
          detail: expect.stringContaining('/etc/hostname') as string,
        }),
        'PDF definition points to a file or an address: refused',
      );
    } finally {
      error.mockRestore();
    }
  });

  it('is the same 500 for a path that only the guard of the job stops, in its own process', async () => {
    const thrown = await thrownBy(
      pdfDownload({ content: [{ image: 'data:/../../etc/hostname' }] }, { name: 'x' }, runner),
    );
    expect(thrown.message).toContain('refused (resource)');
  });

  it('is a 500 for a definition pdfmake refuses', async () => {
    const thrown = await thrownBy(
      pdfDownload({ content: { text: 'x', font: 'Nowhere' } }, { name: 'x' }, runner),
    );
    expect(thrown.message).toContain('refused (definition)');
  });

  describe('beyond the limits of a job, a 400', () => {
    it('larger than it may be', async () => {
      const thrown = await thrownBy(
        pdfDownload(tableOf(2000), { name: 'x', maxBytes: 4096 }, runner),
      );
      expect(thrown).toMatchObject({ statusCode: 400, errorCode: 'ERR_FILE_PDF_TOO_LARGE' });
    });

    it('larger than it may be, by less than one piece the job sends', async () => {
      const { stream } = await pdfDownload({ content: 'x' }, { name: 'x' }, runner);
      const size = (await bytesOf(stream())).length;
      // Within the margin of the runner (one piece, 48 KB): only the count of the bytes ends it.
      const thrown = await thrownBy(
        pdfDownload({ content: 'x' }, { name: 'x', maxBytes: size - 200 }, runner),
      );
      expect(thrown).toMatchObject({ statusCode: 400, errorCode: 'ERR_FILE_PDF_TOO_LARGE' });
      const fits = await pdfDownload({ content: 'x' }, { name: 'x', maxBytes: size + 200 }, runner);
      expect((await bytesOf(fits.stream())).length).toBeGreaterThan(0);
    });

    it('longer than its time', async () => {
      const slow = new JobRunner({ ...LIMITS, timeoutMs: 50 });
      const thrown = await thrownBy(pdfDownload(tableOf(4000), { name: 'x' }, slow));
      expect(thrown).toMatchObject({ statusCode: 400, errorCode: 'ERR_FILE_PDF_TOO_LARGE' });
    });

    it('above its memory (Linux)', async () => {
      const small = new JobRunner({ ...LIMITS, maxMemoryBytes: 8 * MB });
      const thrown = await thrownBy(pdfDownload(tableOf(4000), { name: 'x' }, small));
      expect(thrown).toMatchObject(
        process.platform === 'linux'
          ? { statusCode: 400, errorCode: 'ERR_FILE_PDF_TOO_LARGE' }
          : { message: expect.any(String) as string },
      );
    });
  });

  it('ends the job of a client that went away', async () => {
    const client = new AbortController();
    const made = pdfDownload(
      tableOf(4000),
      { name: 'x', request: new Request('http://localhost/', { signal: client.signal }) },
      runner,
    );
    setTimeout(() => {
      client.abort();
    }, 50);
    expect(await thrownBy(made)).toMatchObject({
      statusCode: 400,
      errorCode: 'ERR_FILE_CLIENT_GONE',
    });
  });

  it('is the 503 of a full line when the server stops meanwhile', async () => {
    const thrown = await thrownBy(
      pdfDownload(
        { content: 'x' },
        { name: 'x' },
        new ScriptedRunner([], new JobFailure('stopped')),
      ),
    );
    expect(thrown).toMatchObject({ statusCode: 503, errorCode: 'ERR_FILE_JOBS_BUSY' });
  });

  it('is a crash when the job ended well without its end: pieces may be missing', async () => {
    const thrown = await thrownBy(
      pdfDownload({ content: 'x' }, { name: 'x' }, new ScriptedRunner([{ chunk: 'JVBERi0=' }])),
    );
    expect(thrown).toBeInstanceOf(JobFailure);
    expect(thrown).toMatchObject({ reason: 'crashed' });
  });

  it('passes a crash of the job on as it is', async () => {
    const crash = new JobFailure('crashed');
    expect(
      await thrownBy(pdfDownload({ content: 'x' }, { name: 'x' }, new ScriptedRunner([], crash))),
    ).toBe(crash);
  });
});
