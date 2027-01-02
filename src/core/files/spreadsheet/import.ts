import type { z } from 'zod';
import { jobConfig } from '../../../config/files';
import { builtInMessage } from '../../../config/platform';
import { BadRequestError, ValidationError, type ErrorDetail } from '../../errors';
import type { LocalizedMessage } from '../../i18n/translate';
import { logger } from '../../logger';
import type { Download } from '../../response/download-response';
import { FILE_ERRORS } from '../files.errors';
import {
  FILE_MESSAGES,
  importHeadersMismatchMessage,
  importTooManyRowsMessage,
} from '../files.messages';
import { jobsBusy } from '../job/job-errors';
import { JobFailure, jobRunner, type JobRunner } from '../job/job-runner';
import type { ColumnKind } from './cells';
import { SPREADSHEET_CONTENT_TYPES } from './export';
import { convertCell } from './import-cells';
import {
  isEmptyCell as isEmpty,
  MAX_CELL_CHARACTERS,
  type ReadXlsxMessage,
  type SentCell,
} from './read-xlsx-job';
import { columnLetter, sheetNameOf, writeXlsxSheetStream } from './xlsx';

/** One column of an import and of its template: the header, the field it fills, its kind. */
export interface ImportColumn<TField extends string = string> {
  header: string;
  /** The key of the row given to the schema: like a field of a JSON body (camelCase). */
  field: TField;
  kind: ColumnKind;
  /** In characters, in the template; Excel's default otherwise. */
  width?: number;
}

export interface SpreadsheetImport<TRow> {
  /** In the order of the template, which is made from them (`importTemplateDownload()`). */
  columns: readonly ImportColumn[];
  /** Of one row, as for a JSON body: usually the DTO of creating one record. */
  schema: z.ZodType<TRow>;
  /** The zone the wall-clock times of `instant` columns are in (IANA name); default `UTC`. */
  timeZone?: string;
  /** Data rows at most; default `FILES_IMPORT_MAX_ROWS`. */
  maxRows?: number;
  /** The request that sent the workbook: a client that goes away ends the reading. */
  request?: Request;
}

/** What the rows of a job may take in all, at least: far more than the default 10,000 rows need. */
const MIN_JOB_OUTPUT_BYTES = 32 * 1024 * 1024;

/** The average bytes of JSON a sent cell may take; the limit grows with the rows and columns. */
const OUTPUT_BYTES_PER_CELL = 256;

/** One cell as JSON at worst: every character escaped (`\u0000`), its quotes and comma. */
const MAX_CELL_JSON_BYTES = MAX_CELL_CHARACTERS * 6 + 16;

/** A server that stops restarts within seconds, behind a load balancer sooner. */
const STOPPED_RETRY_AFTER_SECONDS = 5;

/** What one answer lists at most (D96). */
const MAX_DETAILS = 100;

const BOM_OR_SPACE = /^[\s\ufeff]+|\s+$/g;

const headerText = (cell: SentCell | undefined): string =>
  typeof cell === 'string' ? cell.replace(BOM_OR_SPACE, '') : '';

const headersMismatch = (columns: readonly ImportColumn[]): BadRequestError =>
  new BadRequestError(importHeadersMismatchMessage(columns.map(({ header }) => header)), {
    code: FILE_ERRORS.FILE_IMPORT_HEADERS_MISMATCH,
  });

/** The first row holds the headers of the template, in order, and nothing after them. */
const assertHeaders = (
  columns: readonly ImportColumn[],
  { row, cells, beyond }: { row: number; cells: readonly SentCell[]; beyond?: number },
): void => {
  const matches =
    row === 0 &&
    beyond === undefined &&
    columns.every((column, index) => headerText(cells[index]) === column.header);
  if (!matches) throw headersMismatch(columns);
};

const failureOf = (failure: JobFailure): Error => {
  switch (failure.reason) {
    case 'memory':
    case 'time':
    case 'output':
      return new BadRequestError(FILE_MESSAGES.IMPORT_TOO_HEAVY, {
        code: FILE_ERRORS.FILE_IMPORT_UNREADABLE,
      });
    case 'abandoned':
      // The workbook arrived whole: the client left while it was being read (as for a PDF).
      return new BadRequestError(FILE_MESSAGES.CLIENT_GONE, { code: FILE_ERRORS.FILE_CLIENT_GONE });
    case 'stopped':
      // The server is going away: another one, or this one started again, takes it.
      return jobsBusy(STOPPED_RETRY_AFTER_SECONDS);
    case 'crashed':
      return failure;
  }
};

/** Checks one row: its cells turned into the values of its fields, then the schema. */
const checkRow = <TRow>(
  sheet: SpreadsheetImport<TRow>,
  rowNumber: number,
  cells: readonly SentCell[],
  beyond: number | undefined,
): { row: TRow } | { problems: ErrorDetail[] } => {
  /** By column, the row itself last: the order a person reads the row in. */
  const problems = new Map<number, ErrorDetail>();
  const input: Record<string, unknown> = {};
  const columnOf = new Map<string, number>();
  sheet.columns.forEach((column, index) => {
    columnOf.set(column.field, index);
    const converted = convertCell(column.kind, cells[index] ?? null, sheet.timeZone ?? 'UTC');
    if ('problem' in converted) {
      problems.set(index, cellProblem(column, index, rowNumber, converted.problem));
    } else input[column.field] = converted.value;
  });

  const parsed = sheet.schema.safeParse(input, { error: builtInMessage });
  // Written beside the template: it has no field to go to.
  if (beyond !== undefined) {
    problems.set(sheet.columns.length, {
      field: `${columnLetter(beyond)}${String(rowNumber)}`,
      verbatimField: true,
      message: FILE_MESSAGES.IMPORT_CELL_WITHOUT_COLUMN,
    });
  }
  if (parsed.success && problems.size === 0) return { row: parsed.data };
  for (const issue of parsed.error?.issues ?? []) {
    const index = columnOf.get(String(issue.path.at(0))) ?? sheet.columns.length + 1;
    // A cell already named for its kind is not named again by the schema.
    if (problems.has(index)) continue;
    problems.set(
      index,
      index > sheet.columns.length
        ? { field: String(rowNumber), verbatimField: true, message: issue.message }
        : cellProblem(sheet.columns[index], index, rowNumber, issue.message),
    );
  }
  return { problems: [...problems].sort(([a], [b]) => a - b).map(([, problem]) => problem) };
};

/** `B3`, and the header in the message: the cell as Excel shows it. */
const cellProblem = (
  column: ImportColumn,
  index: number,
  rowNumber: number,
  message: string | LocalizedMessage,
): ErrorDetail => ({
  field: `${columnLetter(index)}${String(rowNumber)}`,
  verbatimField: true,
  message:
    typeof message === 'string'
      ? `${column.header}: ${message}`
      : { id: `${column.header}: ${message.id}`, en: `${column.header}: ${message.en}` },
});

/**
 * The rows of an imported workbook, checked (D136): a job in its own process reads the first
 * sheet, the server checks every row with `schema`. Every row or none: a wrong row is a 400 naming
 * its cells (at most 100, D96), and a workbook that cannot be read within the limits of the runner
 * is a 400 too. Store the result with `createManyForParent()` (D122).
 */
export const readSpreadsheetImport = async <TRow>(
  path: string,
  sheet: SpreadsheetImport<TRow>,
  runner: JobRunner = jobRunner,
): Promise<TRow[]> => {
  const maxRows = sheet.maxRows ?? jobConfig.importMaxRows;
  const rows: TRow[] = [];
  const problems: ErrorDetail[] = [];
  /** What the messages of the job told so far. */
  const read: { headerSeen: boolean; dataRows: number; outcome?: ReadXlsxMessage } = {
    headerSeen: false,
    dataRows: 0,
  };

  const take = (message: ReadXlsxMessage): void => {
    if (!('row' in message) || !('cells' in message)) {
      read.outcome = message;
      return;
    }
    if (!read.headerSeen) {
      read.headerSeen = true;
      assertHeaders(sheet.columns, message);
      return;
    }
    // The job sends no empty row; one that slips through counts for nothing either.
    if (message.cells.every(isEmpty) && message.beyond === undefined) return;
    read.dataRows += 1;
    if (read.dataRows > maxRows) {
      throw new BadRequestError(importTooManyRowsMessage(maxRows), {
        code: FILE_ERRORS.FILE_IMPORT_TOO_MANY_ROWS,
      });
    }
    if (problems.length >= MAX_DETAILS) return;
    const checked = checkRow(sheet, message.row + 1, message.cells, message.beyond);
    if ('row' in checked) rows.push(checked.row);
    else problems.push(...checked.problems.slice(0, MAX_DETAILS - problems.length));
  };

  const sentCells = sheet.columns.length;
  try {
    await runner.run({
      job: 'read-xlsx',
      // The header, the rows, and one more to know there are too many; of each the cells of the
      // template (and where something was written beside it).
      args: [path, String(maxRows + 2), String(sentCells)],
      maxOutputBytes: Math.max(
        MIN_JOB_OUTPUT_BYTES,
        (maxRows + 2) * sentCells * OUTPUT_BYTES_PER_CELL,
      ),
      maxLineBytes: sentCells * MAX_CELL_JSON_BYTES + 64,
      signal: sheet.request?.signal,
      onMessage: (message) => {
        take(message as ReadXlsxMessage);
      },
    });
  } catch (err: unknown) {
    throw err instanceof JobFailure ? failureOf(err) : err;
  }

  if (read.outcome === undefined || !('refused' in read.outcome || 'end' in read.outcome)) {
    // Ended well but said nothing of its end: a broken job, not a file to blame.
    logger.error({ job: 'read-xlsx' }, 'Job ended without its last message');
    throw new JobFailure('crashed');
  }
  if ('refused' in read.outcome) {
    logger.info(
      { job: 'read-xlsx', refused: read.outcome.refused, detail: read.outcome.detail },
      'Workbook of an import refused',
    );
    throw new BadRequestError(
      read.outcome.refused === 'unreadable'
        ? FILE_MESSAGES.IMPORT_UNREADABLE
        : FILE_MESSAGES.IMPORT_TOO_HEAVY,
      { code: FILE_ERRORS.FILE_IMPORT_UNREADABLE },
    );
  }
  if (!read.headerSeen) throw headersMismatch(sheet.columns);
  if (problems.length > 0) {
    throw new ValidationError(FILE_MESSAGES.IMPORT_INVALID_ROWS, {
      code: FILE_ERRORS.FILE_IMPORT_INVALID_ROWS,
      details: problems,
    });
  }
  if (rows.length === 0) {
    throw new BadRequestError(FILE_MESSAGES.IMPORT_NO_ROWS, {
      code: FILE_ERRORS.FILE_IMPORT_NO_ROWS,
    });
  }
  return rows;
};

/**
 * The template of an import: an XLSX of the headers of `columns`, in the same order (the header
 * bold, frozen and filtered). Filled in and sent back, it is read by `readSpreadsheetImport()`
 * with the same columns.
 */
export const importTemplateDownload = (
  name: string,
  columns: readonly ImportColumn[],
): Download => ({
  contentType: SPREADSHEET_CONTENT_TYPES.xlsx,
  fileName: `${name}.xlsx`,
  disposition: 'attachment',
  stream: () =>
    writeXlsxSheetStream(
      sheetNameOf(name),
      columns.map(({ header }) => header),
      columns.map(({ width }) => width),
      (async function* (): AsyncGenerator<never> {})(),
    ),
});
