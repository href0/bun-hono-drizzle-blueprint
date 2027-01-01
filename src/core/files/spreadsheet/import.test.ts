import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openXlsx, saveXlsx, writeXlsx, type CellValue } from 'hucre/xlsx';
import readXlsxFile from 'read-excel-file/node';
import { z } from 'zod';
import { MISBEHAVING_JOBS_ENTRY } from '../../../../test/helpers/misbehaving-jobs';
import { sampleZip, workbookBomb, WORKBOOK_PARTS } from '../../../../test/helpers/sample-files';
import type { ErrorDetail } from '../../errors';
import type { LocalizedMessage } from '../../i18n/translate';
import { JobFailure, JobRunner, type JobLimits, type JobRequest } from '../job/job-runner';
// The public names, as a module of the project imports them (`src/core/files`).
import { importTemplateDownload, readSpreadsheetImport, type ImportColumn } from '.';
import { MAX_CELL_CHARACTERS } from './read-xlsx-job';

const MB = 1024 * 1024;

const COLUMNS: readonly ImportColumn[] = [
  { header: 'Name', field: 'name', kind: 'text', width: 40 },
  { header: 'Hours', field: 'hours', kind: 'integer' },
  { header: 'Price', field: 'price', kind: 'decimal' },
  { header: 'Due', field: 'due', kind: 'date' },
  { header: 'Done', field: 'done', kind: 'boolean' },
  { header: 'Starts at', field: 'startsAt', kind: 'instant' },
];

const SCHEMA = z.object({
  name: z.string().min(1).max(20),
  hours: z.number().int().min(0).optional(),
  price: z.string().optional(),
  due: z.string().optional(),
  done: z.boolean().default(false),
  startsAt: z.string().optional(),
});

const HEADER = COLUMNS.map(({ header }) => header);

const LIMITS: JobLimits = {
  concurrency: 2,
  queueLength: 2,
  timeoutMs: 10_000,
  maxMemoryBytes: 256 * MB,
};

const runner = new JobRunner(LIMITS);

const folder = mkdtempSync(join(tmpdir(), 'import-test-'));
let files = 0;

/** A workbook on the disk, as the import reads it. */
const onDisk = async (content: Uint8Array): Promise<string> => {
  files += 1;
  const path = join(folder, `workbook-${String(files)}.xlsx`);
  await Bun.write(path, content);
  return path;
};

const workbookOf = async (rows: CellValue[][]): Promise<string> =>
  onDisk(await writeXlsx({ sheets: [{ name: 'Tasks', rows }] }));

const bytesOf = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> =>
  new Uint8Array(await new Response(stream).arrayBuffer());

/** The template, filled in below its header the way a person would. */
const filledTemplate = async (rows: CellValue[][]): Promise<string> => {
  const template = importTemplateDownload('tasks', COLUMNS);
  const workbook = await openXlsx(await bytesOf(template.stream()));
  workbook.sheets[0].rows.push(...rows);
  return onDisk(await saveXlsx(workbook));
};

/** What an import threw: an `ApiError`, or the `JobFailure` of a crash. */
interface Thrown {
  statusCode?: number;
  errorCode?: string;
  details: ErrorDetail[];
  userMessage: LocalizedMessage;
  reason?: string;
}

const errorOf = async (promise: Promise<unknown>): Promise<Thrown> =>
  promise.then(
    () => {
      throw new Error('expected a failure');
    },
    (error: unknown) => error as Thrown,
  );

const importOf = (path: string, options: { maxRows?: number; request?: Request } = {}) =>
  readSpreadsheetImport(
    path,
    { columns: COLUMNS, schema: SCHEMA, timeZone: 'Asia/Jakarta', ...options },
    runner,
  );

describe('importTemplateDownload', () => {
  it('is an XLSX of the headers of the columns, read back by another library', async () => {
    const template = importTemplateDownload('project-tasks-import', COLUMNS);
    expect(template).toMatchObject({
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: 'project-tasks-import.xlsx',
      disposition: 'attachment',
    });
    const [sheet] = await readXlsxFile(Buffer.from(await bytesOf(template.stream())));
    expect(sheet.data).toEqual([HEADER]);
  });
});

describe('readSpreadsheetImport (D136)', () => {
  it('takes the template back, filled in: every row, each field as its kind', async () => {
    const path = await filledTemplate([
      [
        'Tugas A',
        3,
        12.5,
        new Date('2026-02-03T00:00:00Z'),
        true,
        new Date('2026-02-03T08:30:00Z'),
      ],
      // A row left empty in the middle is no row.
      [null, null, null, null, null, null],
      ['  12345 ', '4', '0012.50', '2026-02-04', 'false', '2026-02-04T08:30:00Z'],
      ['Tugas C'],
    ]);
    expect(await importOf(path)).toEqual([
      {
        name: 'Tugas A',
        hours: 3,
        price: '12.5',
        due: '2026-02-03',
        done: true,
        startsAt: '2026-02-03T01:30:00.000Z',
      },
      {
        name: '12345',
        hours: 4,
        price: '0012.50',
        due: '2026-02-04',
        done: false,
        startsAt: '2026-02-04T08:30:00.000Z',
      },
      { name: 'Tugas C', done: false },
    ]);
  });

  it('a wrong row names its cell and column, and nothing is returned', async () => {
    const path = await workbookOf([
      HEADER,
      ['Tugas A', 1],
      ['', 'dua'],
      ['A name that is far too long', 2, '1,5'],
    ]);
    const error = await errorOf(importOf(path));
    expect(error).toMatchObject({ statusCode: 400, errorCode: 'ERR_FILE_IMPORT_INVALID_ROWS' });
    expect(error.details.map(({ field }) => field)).toEqual(['A3', 'B3', 'A4', 'C4']);
    expect(error.details[1]).toMatchObject({ verbatimField: true });
    expect(error.details[1].message).toEqual({
      id: 'Hours: harus bilangan bulat',
      en: 'Hours: must be a whole number',
    });
    // The schema speaks after the kinds: its message, with the header.
    expect((error.details[0].message as string).startsWith('Name: ')).toBe(true);
  });

  it('names at most 100 cells (D96)', async () => {
    const rows = Array.from({ length: 150 }, () => ['Tugas', 'x']);
    const error = await errorOf(importOf(await workbookOf([HEADER, ...rows])));
    expect(error.details).toHaveLength(100);
    expect(error.details.at(-1)?.field).toBe('B101');
  });

  it('the first row must be the header of the template, and nothing after it', async () => {
    const wrong = [
      [['Nama', ...HEADER.slice(1)]],
      [HEADER.slice(0, 3)],
      [[...HEADER, 'Notes']],
      [],
    ];
    for (const rows of wrong) {
      const error = await errorOf(importOf(await workbookOf([...rows, ['Tugas A']])));
      expect(error.errorCode).toBe('ERR_FILE_IMPORT_HEADERS_MISMATCH');
      expect(error.userMessage.en).toContain(HEADER.join(', '));
    }
    expect(
      await importOf(await workbookOf([[' Name ', ...HEADER.slice(1), null], ['Tugas']])),
    ).toHaveLength(1);
  });

  it('the header alone is no import, and more rows than the limit neither', async () => {
    const empty = await errorOf(importOf(await workbookOf([HEADER, []])));
    expect(empty.errorCode).toBe('ERR_FILE_IMPORT_NO_ROWS');

    const four = await workbookOf([HEADER, ['a'], ['b'], ['c'], ['d']]);
    expect(await importOf(four, { maxRows: 4 })).toHaveLength(4);
    const tooMany = await errorOf(importOf(four, { maxRows: 3 }));
    expect(tooMany).toMatchObject({ statusCode: 400, errorCode: 'ERR_FILE_IMPORT_TOO_MANY_ROWS' });
  });

  it('rows of spaces never hide rows beyond the limit', async () => {
    const rows = [
      HEADER,
      [' '],
      [''],
      ['   '],
      ...Array.from({ length: 10 }, (_, i) => [`t${String(i)}`]),
    ];
    const spaced = await workbookOf(rows);
    const tooMany = await errorOf(importOf(spaced, { maxRows: 5 }));
    expect(tooMany.errorCode).toBe('ERR_FILE_IMPORT_TOO_MANY_ROWS');
    expect(await importOf(spaced, { maxRows: 10 })).toHaveLength(10);
  });

  it('a header or a value written beside the template, even after empty columns, is refused', async () => {
    for (const header of [
      [...HEADER, null, 'Notes'],
      [...HEADER, null, null, null, 'Notes'],
    ]) {
      const error = await errorOf(importOf(await workbookOf([header, ['a']])));
      expect(error.errorCode).toBe('ERR_FILE_IMPORT_HEADERS_MISMATCH');
    }
    const far = await errorOf(
      importOf(
        await workbookOf([
          HEADER,
          ['a', null, null, null, null, null, null, null, 'lost'],
          [null, null, null, null, null, null, null, 'only here'],
        ]),
      ),
    );
    expect(far.details.map(({ field }) => field)).toEqual(['I2', 'A3', 'H3']);
  });

  it('the header is the first row of the sheet, not a later one', async () => {
    const error = await errorOf(importOf(await workbookOf([[' '], HEADER, ['a']])));
    expect(error.errorCode).toBe('ERR_FILE_IMPORT_HEADERS_MISMATCH');
  });

  it('a value in a column the template does not have is named, not dropped', async () => {
    const error = await errorOf(
      importOf(await workbookOf([HEADER, ['a'], ['b', 1, 2, null, null, null, 'note']])),
    );
    expect(error.details).toEqual([
      {
        field: 'G3',
        verbatimField: true,
        message: {
          id: 'Kolom ini tidak ada di templat: kosongkan selnya',
          en: 'This column is not in the template: leave the cell empty',
        },
      },
    ]);
  });

  it('a ZIP that only looks like a workbook, or a cell Excel could not hold, cannot be read', async () => {
    const fake = await errorOf(importOf(await onDisk(sampleZip(WORKBOOK_PARTS))));
    expect(fake).toMatchObject({ statusCode: 400, errorCode: 'ERR_FILE_IMPORT_UNREADABLE' });

    const long = await workbookOf([HEADER, ['x'.repeat(MAX_CELL_CHARACTERS + 1)]]);
    expect((await errorOf(importOf(long))).errorCode).toBe('ERR_FILE_IMPORT_UNREADABLE');
  });

  it('the malicious workbook is stopped at the memory limit, and the server keeps serving', async () => {
    const path = await onDisk(await workbookBomb(HEADER));
    let longestPause = 0;
    let last = performance.now();
    const ticks = setInterval(() => {
      const now = performance.now();
      longestPause = Math.max(longestPause, now - last);
      last = now;
    }, 1);
    const error = await errorOf(importOf(path));
    clearInterval(ticks);
    expect(error).toMatchObject({ statusCode: 400, errorCode: 'ERR_FILE_IMPORT_UNREADABLE' });
    expect(longestPause).toBeLessThan(50);
  });

  it('a client that goes away ends the reading; a full line is a 503', async () => {
    const gone = new AbortController();
    gone.abort();
    const left = await errorOf(
      importOf(await workbookOf([HEADER, ['a']]), {
        request: new Request('http://localhost/', { signal: gone.signal }),
      }),
    );
    expect(left.errorCode).toBe('ERR_FILE_UPLOAD_INCOMPLETE');

    const oneAtATime = new JobRunner({ ...LIMITS, concurrency: 1, queueLength: 0 });
    const bomb = await onDisk(await workbookBomb(HEADER, 200));
    const first = readSpreadsheetImport(bomb, { columns: COLUMNS, schema: SCHEMA }, oneAtATime);
    const second = await errorOf(
      readSpreadsheetImport(bomb, { columns: COLUMNS, schema: SCHEMA }, oneAtATime),
    );
    expect(second).toMatchObject({ statusCode: 503, errorCode: 'ERR_FILE_JOBS_BUSY' });
    await errorOf(first);
  });

  it('a job that crashes is a failure of the server; one stopped with it is a 503', async () => {
    const broken = new JobRunner(LIMITS, MISBEHAVING_JOBS_ENTRY);
    const path = await workbookOf([HEADER, ['a']]);
    const crashed = await errorOf(
      readSpreadsheetImport(path, { columns: COLUMNS, schema: SCHEMA }, broken),
    );
    expect(crashed).toBeInstanceOf(JobFailure);
    expect(crashed.reason).toBe('crashed');

    // Ends well, but without its last message: rows may be missing, so nothing is taken.
    const silent = {
      run: ({ onMessage }: JobRequest) => {
        onMessage({ row: 0, cells: HEADER });
        onMessage({ row: 1, cells: ['a'] });
        return Promise.resolve();
      },
    } as unknown as JobRunner;
    const unfinished = await errorOf(
      readSpreadsheetImport(path, { columns: COLUMNS, schema: SCHEMA }, silent),
    );
    expect(unfinished.reason).toBe('crashed');

    const stopping = new JobRunner(LIMITS);
    await stopping.stopAll();
    const stopped = await errorOf(
      readSpreadsheetImport(path, { columns: COLUMNS, schema: SCHEMA }, stopping),
    );
    expect(stopped).toMatchObject({ statusCode: 503, errorCode: 'ERR_FILE_JOBS_BUSY' });
  });
});

process.on('beforeExit', () => {
  rmSync(folder, { recursive: true, force: true });
});
