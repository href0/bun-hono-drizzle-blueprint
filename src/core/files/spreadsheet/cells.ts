import type { Temporal } from 'temporal-polyfill';

/**
 * What a column holds; each kind is written so that Excel and a CSV reader take it as what it is.
 *
 * - `text`: a string, never a formula (in a CSV `=`, `+`, `-`, `@`, a tab and a return at the start
 *   get a `'` in front).
 * - `integer`: a number; above 15 digits it is written as text, because Excel rounds it.
 * - `decimal`: the text of an exact decimal (R99); a number while 15 significant digits hold it
 *   exactly, text beyond.
 * - `instant`: the wall-clock time in the zone of the export, to the second.
 * - `date`: a calendar date.
 * - `boolean`.
 */
export type ColumnKind = 'text' | 'integer' | 'decimal' | 'instant' | 'date' | 'boolean';

interface ValueOf {
  text: string;
  integer: number;
  decimal: string;
  instant: Temporal.Instant;
  date: Temporal.PlainDate;
  boolean: boolean;
}

/** One column of an export: its header, its kind and how a row gives its value. */
export type SpreadsheetColumn<TRow> = {
  [K in ColumnKind]: {
    header: string;
    kind: K;
    value: (row: TRow) => ValueOf[K] | null | undefined;
    /** In characters; Excel's default otherwise. */
    width?: number;
  };
}[ColumnKind];

/** What an export needs of one sheet. */
export interface SheetDefinition<TRow> {
  columns: readonly SpreadsheetColumn<TRow>[];
  /** The zone `instant` columns are written in (IANA name). */
  timeZone: string;
}

/** What Excel keeps exactly: 15 significant digits of a double. */
const EXACT_DIGITS = 15;

/** The start of a text that a spreadsheet would run as a formula (OWASP CSV injection). */
const FORMULA_START = /^[=+\-@\t\r]/;

/** A cell of one row, before it is written in a format. */
export type Cell =
  | { kind: 'empty' }
  | { kind: 'text'; value: string }
  /** A number too long for Excel, written as its exact digits: text in XLSX, as it is in a CSV. */
  | { kind: 'digits'; value: string }
  | { kind: 'number'; value: number; text: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'datetime'; wallClock: Temporal.PlainDateTime; dateOnly: boolean };

const significantDigits = (digits: string): number => digits.replace(/^0+/, '').length || 1;

/** `-0012.50` → 4 significant digits; anything else than a plain decimal → `undefined`. */
const exactDigitsOf = (text: string): number | undefined => {
  const match = /^-?(\d+)(?:\.(\d+))?$/.exec(text);
  if (match === null) return undefined;
  const whole = match[1].replace(/^0+/, '');
  const fraction = match.at(2) ?? '';
  return whole === '' ? significantDigits(fraction) : whole.length + fraction.length;
};

/** Anything but a plain decimal (`NaN`, `1,5`, `=1+1`) is text, with the guards of a text. */
const numberOrText = (text: string): Cell => {
  const digits = exactDigitsOf(text);
  if (digits === undefined) return { kind: 'text', value: text };
  return digits <= EXACT_DIGITS
    ? { kind: 'number', value: Number(text), text }
    : { kind: 'digits', value: text };
};

const convert = (kind: ColumnKind, value: unknown, timeZone: string): Cell => {
  switch (kind) {
    case 'text':
      return { kind: 'text', value: value as string };
    case 'boolean':
      return { kind: 'boolean', value: value as boolean };
    case 'integer': {
      const number = value as number;
      if (!Number.isFinite(number)) return { kind: 'empty' };
      return numberOrText(
        Number.isSafeInteger(number) ? String(number) : BigInt(number).toString(),
      );
    }
    case 'decimal':
      return numberOrText(value as string);
    case 'instant':
      return {
        kind: 'datetime',
        wallClock: (value as Temporal.Instant)
          .toZonedDateTimeISO(timeZone)
          .toPlainDateTime()
          .round({ smallestUnit: 'second', roundingMode: 'trunc' }),
        dateOnly: false,
      };
    case 'date':
      return {
        kind: 'datetime',
        wallClock: (value as Temporal.PlainDate).toPlainDateTime(),
        dateOnly: true,
      };
  }
};

/** The cells of `row`, one per column. */
export const cellsOf = <TRow>(
  row: TRow,
  columns: readonly SpreadsheetColumn<TRow>[],
  timeZone: string,
): Cell[] =>
  columns.map((column) => {
    const value: unknown = column.value(row);
    return value === null || value === undefined
      ? { kind: 'empty' }
      : convert(column.kind, value, timeZone);
  });

/** A text a spreadsheet opens as text, not as a formula. */
export const inertText = (text: string): string => (FORMULA_START.test(text) ? `'${text}` : text);
