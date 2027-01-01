import { uploadConfig } from '../../../config/files';
import { getRequestContext, runWithRequestContext } from '../../context/request-context';
import { BadRequestError } from '../../errors';
import type { Download } from '../../response/download-response';
import { FILE_ERRORS } from '../files.errors';
import { exportTooManyRowsMessage } from '../files.messages';
import { cellsOf, type Cell, type SheetDefinition } from './cells';
import { writeCsvStream } from './csv';
import { writeXlsxSheetStream } from './xlsx';

export const SPREADSHEET_FORMATS = ['xlsx', 'csv'] as const;

export type SpreadsheetFormat = (typeof SPREADSHEET_FORMATS)[number];

export const SPREADSHEET_CONTENT_TYPES: Readonly<Record<SpreadsheetFormat, string>> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
};

/** One page of rows and where the next one starts, like a cursor list (D120). */
export interface RowPage<TRow> {
  rows: readonly TRow[];
  /** `null` on the last page. */
  nextCursor: string | null;
}

export interface SpreadsheetExport<TRow> extends SheetDefinition<TRow> {
  format: SpreadsheetFormat;
  /** Without an ending: the one of the format is added. Also the name of the sheet. */
  name: string;
  /**
   * The page after `cursor` (the first without one), read under the scope and filters of the
   * list it exports. Called while the file is sent, in the request context of the handler.
   */
  page: (cursor: string | undefined) => Promise<RowPage<TRow>>;
}

/** Excel refuses a longer sheet name, and these characters. */
const sheetNameOf = (name: string): string =>
  name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet1';

/**
 * Pages of cells, one query at a time, each after the client took the one before. The request
 * context of the handler goes with every query: the scope of the owner (D107) reads the actor.
 */
async function* pagesOf<TRow>(
  { page, columns, timeZone }: SpreadsheetExport<TRow>,
  run: <T>(fn: () => Promise<T>) => Promise<T>,
): AsyncGenerator<Cell[][]> {
  let cursor: string | undefined;
  for (;;) {
    const { rows, nextCursor } = await run(() => page(cursor));
    yield rows.map((row) => cellsOf(row, columns, timeZone));
    if (nextCursor === null) return;
    cursor = nextCursor;
  }
}

/**
 * A spreadsheet of rows, for a `DownloadResponse` (D135): written while it is sent, so the server
 * is never held by it and its memory does not grow with the rows. Check the number of rows before
 * (`assertExportable()`): once sending started, a failure can only cut the connection, which the client
 * sees as a broken download, not as a file that looks whole.
 */
export const spreadsheetDownload = <TRow>(sheet: SpreadsheetExport<TRow>): Download => {
  const context = getRequestContext();
  const run = <T>(fn: () => Promise<T>): Promise<T> =>
    context === undefined ? fn() : runWithRequestContext(context, fn);
  const headers = sheet.columns.map(({ header }) => header);
  return {
    contentType: SPREADSHEET_CONTENT_TYPES[sheet.format],
    fileName: `${sheet.name}.${sheet.format}`,
    disposition: 'attachment',
    stream: () =>
      sheet.format === 'csv'
        ? writeCsvStream(headers, pagesOf(sheet, run))
        : writeXlsxSheetStream(
            sheetNameOf(sheet.name),
            headers,
            sheet.columns.map(({ width }) => width),
            pagesOf(sheet, run),
          ),
  };
};

/**
 * Refuses an export of more than `limit` rows with a 400, while nothing has been sent: count the
 * rows with the same scope and filters as the pages, in the handler.
 */
export const assertExportable = (
  count: number,
  limit: number = uploadConfig.exportMaxRows,
): void => {
  if (count > limit) {
    throw new BadRequestError(exportTooManyRowsMessage(count, limit), {
      code: FILE_ERRORS.FILE_EXPORT_TOO_MANY_ROWS,
    });
  }
};
