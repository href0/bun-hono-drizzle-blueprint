import { describe, expect, it, spyOn } from 'bun:test';
import { readXlsx } from 'hucre/xlsx';
import readXlsxFile from 'read-excel-file/node';
import { Temporal } from 'temporal-polyfill';
import {
  runWithRequestContext,
  getActor,
  type RequestContext,
} from '../../context/request-context';
import { logger } from '../../logger';
import { DownloadResponse } from '../../response/download-response';
import { writeCsvStream } from './csv';
import type { RowPage } from './export';
// The public names, as a module of the project imports them (`src/core/files`).
import {
  assertExportable,
  SPREADSHEET_CONTENT_TYPES,
  SPREADSHEET_FORMATS,
  spreadsheetDownload,
  type SpreadsheetColumn,
} from '.';

interface Task {
  name: string;
  amount: string;
  createdAt: Temporal.Instant;
}

const columns: readonly SpreadsheetColumn<Task>[] = [
  { header: 'Name', kind: 'text', value: (task) => task.name },
  { header: 'Amount', kind: 'decimal', value: (task) => task.amount },
  { header: 'Created at', kind: 'instant', value: (task) => task.createdAt },
];

const tasks = (count: number, from = 0): Task[] =>
  Array.from({ length: count }, (_, index) => ({
    name: `Task ${String(from + index)}`,
    amount: `${String(from + index)}.50`,
    createdAt: Temporal.Instant.from('2026-12-31T17:00:00Z'),
  }));

/** `total` rows in pages of `size`, with what each call saw. */
const pagesOf = (total: number, size: number, rows = tasks(total)) => {
  const calls: (string | undefined)[] = [];
  const page = (cursor: string | undefined): Promise<RowPage<Task>> => {
    calls.push(cursor);
    const start = cursor === undefined ? 0 : Number(cursor);
    const end = Math.min(start + size, total);
    return Promise.resolve({
      rows: rows.slice(start, end),
      nextCursor: end < total ? String(end) : null,
    });
  };
  return { page, calls };
};

const bytesOf = (stream: ReadableStream<Uint8Array>): Promise<Buffer> =>
  new Response(stream).arrayBuffer().then((buffer) => Buffer.from(buffer));

describe('spreadsheetDownload (D135)', () => {
  it('an XLSX is read back by another library: header, decimals, the time of the zone, formulas as text', async () => {
    const rows: Task[] = [
      ...tasks(2),
      {
        name: '=HYPERLINK("http://x")',
        amount: '12345678901234.567',
        createdAt: Temporal.Instant.from('2027-01-01T00:00:00Z'),
      },
      // An error literal of Excel stays text.
      {
        name: '#N/A',
        amount: '-1234567890123456.5',
        createdAt: Temporal.Instant.from('2027-01-01T00:00:00Z'),
      },
    ];
    const { page } = pagesOf(rows.length, 2, rows);
    const download = spreadsheetDownload({
      format: 'xlsx',
      name: 'tasks',
      columns,
      timeZone: 'Asia/Jakarta',
      page,
    });
    expect([download.fileName, download.disposition]).toEqual(['tasks.xlsx', 'attachment']);
    const [sheet] = await readXlsxFile(await bytesOf(download.stream()));
    expect(sheet.sheet).toBe('tasks');
    expect(sheet.data).toEqual([
      ['Name', 'Amount', 'Created at'],
      ['Task 0', 0.5, new Date('2027-01-01T00:00:00Z')],
      ['Task 1', 1.5, new Date('2027-01-01T00:00:00Z')],
      ['=HYPERLINK("http://x")', '12345678901234.567', new Date('2027-01-01T07:00:00Z')],
      ['#N/A', '-1234567890123456.5', new Date('2027-01-01T07:00:00Z')],
    ]);
  });

  it('a CSV is UTF-8 with its mark, quoted where needed, exact, and never a formula', async () => {
    const rows: Task[] = [
      {
        name: 'Rapat, "penting"',
        amount: '12345678901234.567',
        createdAt: Temporal.Instant.from('2026-12-31T17:00:00Z'),
      },
      { name: '=1+1', amount: '-0.10', createdAt: Temporal.Instant.from('2027-01-01T00:00:00Z') },
      {
        name: '-x',
        amount: '-1234567890123456.5',
        createdAt: Temporal.Instant.from('2027-01-01T00:00:00Z'),
      },
    ];
    const { page } = pagesOf(rows.length, 1, rows);
    const download = spreadsheetDownload({
      format: 'csv',
      name: 'tasks',
      columns,
      timeZone: 'Asia/Jakarta',
      page,
    });
    expect([download.contentType, download.fileName]).toEqual([
      'text/csv; charset=utf-8',
      'tasks.csv',
    ]);
    expect(
      new TextDecoder('utf-8', { ignoreBOM: true }).decode(await bytesOf(download.stream())),
    ).toBe(
      '\ufeffName,Amount,Created at\r\n' +
        '"Rapat, ""penting""",12345678901234.567,2027-01-01 00:00:00\r\n' +
        "'=1+1,-0.10,2027-01-01 07:00:00\r\n" +
        "'-x,-1234567890123456.5,2027-01-01 07:00:00\r\n",
    );
  });

  it('asks for the next page only when the client took the one before, in the context of the handler', async () => {
    const { calls, page } = pagesOf(5, 2);
    const actors: string[] = [];
    const context = { requestId: 'r', actor: 'user:ada' } as unknown as RequestContext;
    const download = runWithRequestContext(context, () =>
      spreadsheetDownload({
        format: 'csv',
        name: 't',
        columns,
        timeZone: 'UTC',
        page: (cursor) => {
          actors.push(getActor());
          return page(cursor);
        },
      }),
    );
    const reader = download.stream().getReader();
    await reader.read(); // the header
    expect(calls).toEqual([]);
    await reader.read();
    expect(calls).toEqual([undefined]);
    while (!(await reader.read()).done);
    expect(calls).toEqual([undefined, '2', '4']);
    // Read outside of any request, as a server sends the body.
    expect(actors).toEqual(['user:ada', 'user:ada', 'user:ada']);
  });

  it('the header of an XLSX is frozen and filtered', async () => {
    const { page } = pagesOf(3, 2);
    const bytes = await bytesOf(
      spreadsheetDownload({
        format: 'xlsx',
        name: 'tasks',
        columns,
        timeZone: 'UTC',
        page,
      }).stream(),
    );
    const [sheet] = (await readXlsx(new Uint8Array(bytes))).sheets;
    expect(sheet.freezePane).toMatchObject({ rows: 1 });
    expect(sheet.autoFilter).toMatchObject({ range: 'A1:C1' });
  });

  it('a CSV that is cancelled releases its source', async () => {
    let released = false;
    const pages: AsyncIterable<never[][]> = {
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.resolve({ done: false, value: [] }),
        return: () => {
          released = true;
          return Promise.resolve({ done: true, value: undefined });
        },
      }),
    };
    const reader = writeCsvStream(['a'], pages).getReader();
    await reader.read();
    await reader.cancel();
    expect(released).toBe(true);
  });

  it('a client that goes away stops the pages of a CSV', async () => {
    const { calls, page } = pagesOf(5000, 1000);
    const reader = spreadsheetDownload({ format: 'csv', name: 't', columns, timeZone: 'UTC', page })
      .stream()
      .getReader();
    await reader.read();
    await reader.read();
    await reader.cancel();
    expect(calls).toEqual([undefined]);
  });

  it('a source that fails on the way errors the file and is logged once, in either format', async () => {
    const error = spyOn(logger, 'error').mockImplementation(() => undefined);
    try {
      for (const format of ['csv', 'xlsx'] as const) {
        const reason = new Error('database gone');
        let asked = 0;
        const download = spreadsheetDownload({
          format,
          name: 't',
          columns,
          timeZone: 'UTC',
          page: () =>
            asked++ === 0
              ? Promise.resolve({ rows: tasks(3), nextCursor: 'x' })
              : Promise.reject(reason),
        });
        const body = new DownloadResponse(download).body();
        expect(await bytesOf(body).catch((failure: unknown) => failure)).toBe(reason);
      }
      expect(error).toHaveBeenCalledTimes(2);
    } finally {
      error.mockRestore();
    }
  });

  it('50,000 rows never hold the server for more than 50 ms', async () => {
    for (const format of ['csv', 'xlsx'] as const) {
      const { page } = pagesOf(50_000, 1000);
      let [last, longest] = [performance.now(), 0];
      const timer = setInterval(() => {
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
      }, 1);
      try {
        await bytesOf(
          spreadsheetDownload({ format, name: 't', columns, timeZone: 'UTC', page }).stream(),
        );
      } finally {
        clearInterval(timer);
      }
      expect(longest).toBeLessThan(50);
    }
  });
});

describe('SPREADSHEET_FORMATS', () => {
  it('each format has its content type, the one the route documents', () => {
    expect(SPREADSHEET_FORMATS.map((format) => SPREADSHEET_CONTENT_TYPES[format])).toEqual([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv; charset=utf-8',
    ]);
  });
});

describe('assertExportable', () => {
  it('refuses more rows than the limit with a 400 that names both', () => {
    expect(() => {
      assertExportable(10, 10);
    }).not.toThrow();
    expect(() => {
      assertExportable(11, 10);
    }).toThrow(
      expect.objectContaining({
        statusCode: 400,
        errorCode: 'ERR_FILE_EXPORT_TOO_MANY_ROWS',
      }) as Error,
    );
  });
});
