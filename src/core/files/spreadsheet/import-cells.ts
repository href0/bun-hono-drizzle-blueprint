import { Temporal } from 'temporal-polyfill';
import type { LocalizedMessage } from '../../i18n/translate';
import { toIsoUtc } from '../../../utils/datetime.util';
import type { ColumnKind } from './cells';
import type { SentCell } from './read-xlsx-job';

/** The value of a field, as a JSON body would hold it; or why the cell cannot be one. */
export type Converted = { value: unknown } | { problem: LocalizedMessage };

const PLAIN_DECIMAL = /^-?\d+(?:\.\d+)?$/;
const WHOLE_NUMBER = /^-?\d+$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

const PROBLEMS = {
  integer: { id: 'harus bilangan bulat', en: 'must be a whole number' },
  decimal: { id: 'harus angka seperti 12.50', en: 'must be a number like 12.50' },
  boolean: { id: 'harus TRUE atau FALSE', en: 'must be TRUE or FALSE' },
  date: { id: 'harus tanggal (YYYY-MM-DD)', en: 'must be a date (YYYY-MM-DD)' },
  instant: {
    id: 'harus tanggal dan jam, atau waktu ISO 8601 dengan zona',
    en: 'must be a date and time, or an ISO 8601 instant with its offset',
  },
  ambiguous: {
    id: 'jam itu tidak ada, atau ada dua kali, di zona impor',
    en: 'that time does not exist, or exists twice, in the zone of the import',
  },
} as const satisfies Record<string, LocalizedMessage>;

/** Excel has no zones: a date cell holds a wall-clock time, read as the same time in UTC. */
const wallClockOf = (iso: string): Temporal.PlainDateTime =>
  Temporal.Instant.from(iso).toZonedDateTimeISO('UTC').toPlainDateTime();

/** `1.5e-21` → its digits and where the point goes, as JavaScript wrote the shortest form. */
const EXPONENT_FORM = /^(-?)(\d)(?:\.(\d+))?e-(\d+)$/i;

/**
 * A number as the shortest text that reads back as it, never in exponent form: the digits of
 * `String()` with the point moved, so a tiny one keeps every digit instead of becoming `0`.
 */
const numberText = (value: number): string => {
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) return BigInt(value).toString();
  const text = String(value);
  const parts = EXPONENT_FORM.exec(text);
  if (parts === null) return text;
  const [, sign, first, rest = '', exponent] = parts;
  return `${sign}0.${'0'.repeat(Number(exponent) - 1)}${first}${rest}`;
};

const textOf = (cell: Exclude<SentCell, null>): string => {
  if (typeof cell === 'string') return cell.trim();
  if (typeof cell === 'number') return numberText(cell);
  if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE';
  const wallClock = wallClockOf(cell.date);
  return wallClock.toPlainTime().equals(Temporal.PlainTime.from('00:00'))
    ? wallClock.toPlainDate().toString()
    : wallClock.toString({ smallestUnit: 'second' }).replace('T', ' ');
};

const integerOf = (cell: Exclude<SentCell, null>): Converted => {
  if (typeof cell === 'number' && Number.isSafeInteger(cell)) return { value: cell };
  if (typeof cell === 'string' && WHOLE_NUMBER.test(cell.trim())) {
    const value = Number(cell.trim());
    if (Number.isSafeInteger(value)) return { value };
  }
  return { problem: PROBLEMS.integer };
};

const decimalOf = (cell: Exclude<SentCell, null>): Converted => {
  if (typeof cell === 'number') return { value: numberText(cell) };
  if (typeof cell === 'string' && PLAIN_DECIMAL.test(cell.trim())) return { value: cell.trim() };
  return { problem: PROBLEMS.decimal };
};

const booleanOf = (cell: Exclude<SentCell, null>): Converted => {
  if (typeof cell === 'boolean') return { value: cell };
  const text = typeof cell === 'string' ? cell.trim().toUpperCase() : undefined;
  if (text === 'TRUE' || cell === 1) return { value: true };
  if (text === 'FALSE' || cell === 0) return { value: false };
  return { problem: PROBLEMS.boolean };
};

const dateOf = (cell: Exclude<SentCell, null>): Converted => {
  if (typeof cell === 'object') return { value: wallClockOf(cell.date).toPlainDate().toString() };
  if (typeof cell === 'string' && CALENDAR_DATE.test(cell.trim())) return { value: cell.trim() };
  return { problem: PROBLEMS.date };
};

const instantOf = (cell: Exclude<SentCell, null>, timeZone: string): Converted => {
  if (typeof cell === 'object') {
    try {
      const zoned = wallClockOf(cell.date).toZonedDateTime(timeZone, { disambiguation: 'reject' });
      return { value: toIsoUtc(zoned.toInstant()) };
    } catch {
      return { problem: PROBLEMS.ambiguous };
    }
  }
  // Text with its own offset is a moment already; without one it would depend on the reader.
  if (typeof cell === 'string') {
    try {
      return { value: toIsoUtc(Temporal.Instant.from(cell.trim())) };
    } catch {
      return { problem: PROBLEMS.instant };
    }
  }
  return { problem: PROBLEMS.instant };
};

/**
 * The value of one cell for the field of a column, as a client would send it in JSON: the schema
 * of the row checks it afterwards. An empty cell is `undefined`, so the schema says whether the
 * field is required. What Excel does by itself is undone: a number in a `text` column becomes its
 * text, a date its `YYYY-MM-DD`.
 */
export const convertCell = (kind: ColumnKind, cell: SentCell, timeZone: string): Converted => {
  if (cell === null || (typeof cell === 'string' && cell.trim() === ''))
    return { value: undefined };
  switch (kind) {
    case 'text':
      return { value: textOf(cell) };
    case 'integer':
      return integerOf(cell);
    case 'decimal':
      return decimalOf(cell);
    case 'boolean':
      return booleanOf(cell);
    case 'date':
      return dateOf(cell);
    case 'instant':
      return instantOf(cell, timeZone);
  }
};
