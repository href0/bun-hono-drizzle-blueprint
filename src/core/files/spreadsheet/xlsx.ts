import { writeXlsxStream, type StreamStyledCell, type XlsxStreamRow } from 'hucre/xlsx';
import type { Temporal } from 'temporal-polyfill';
import { instantToDate } from '../../../utils/datetime.util';
import type { Cell } from './cells';

const DATETIME_FORMAT = 'yyyy-mm-dd hh:mm:ss';
const DATE_FORMAT = 'yyyy-mm-dd';
const HEADER_STYLE = { font: { bold: true } };

/** Excel has no zones: a wall-clock time is written as the same time in UTC. */
const excelDate = (wallClock: Temporal.PlainDateTime): Date =>
  instantToDate(wallClock.toZonedDateTime('UTC').toInstant());

const valueOf = (cell: Cell): Exclude<StreamStyledCell['value'], undefined> | StreamStyledCell => {
  switch (cell.kind) {
    case 'empty':
      return null;
    // An inline string through `richText`: never a formula, and never an error cell either, which
    // `hucre` makes of a plain string such as `#N/A`.
    case 'text':
    case 'digits':
      return { value: cell.value, richText: [{ text: cell.value }] };
    case 'number':
    case 'boolean':
      return cell.value;
    case 'datetime':
      return {
        value: excelDate(cell.wallClock),
        style: { numFmt: cell.dateOnly ? DATE_FORMAT : DATETIME_FORMAT },
      };
  }
};

async function* rowsOf(
  headers: readonly string[],
  pages: AsyncIterable<readonly Cell[][]>,
): AsyncGenerator<XlsxStreamRow> {
  yield headers.map((text) => ({ value: text, style: HEADER_STYLE }));
  for await (const page of pages) for (const cells of page) yield cells.map(valueOf);
}

/**
 * An XLSX of one sheet as bytes (D135, `hucre` streaming): the header bold and frozen, a filter on
 * it, rows pulled a page at a time. Memory does not grow with the rows (`writeXlsxStream`).
 */
export const writeXlsxSheetStream = (
  sheetName: string,
  headers: readonly string[],
  widths: readonly (number | undefined)[],
  pages: AsyncIterable<readonly Cell[][]>,
): ReadableStream<Uint8Array> =>
  writeXlsxStream(rowsOf(headers, pages), {
    name: sheetName,
    columns: widths.map((width) => (width === undefined ? {} : { width })),
    freezePane: { rows: 1 },
    autoFilter: { range: `A1:${columnLetter(headers.length - 1)}1` },
  });

/** Excel refuses a longer sheet name, and these characters. */
export const sheetNameOf = (name: string): string =>
  name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet1';

/** `0` → `A`, `26` → `AA`. */
export const columnLetter = (index: number): string => {
  let letters = '';
  for (let rest = index; rest >= 0; rest = Math.floor(rest / 26) - 1) {
    letters = String.fromCharCode(65 + (rest % 26)) + letters;
  }
  return letters;
};
