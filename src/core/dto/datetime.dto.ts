import { z } from 'zod';
import { Temporal } from 'temporal-polyfill';
import {
  DateTimeError,
  isValidTimeZone,
  parseCalendarDate,
  parseInstant,
} from '../../utils/datetime.util';

/**
 * Request fields for the three kinds of time (D13). Validation messages describe the expected
 * format and never echo the submitted value.
 */

const INSTANT_EXAMPLE = '2026-10-05T03:00:00Z';

/**
 * What PostgreSQL takes and gives back: it knows no year 0 and writes a year after 9999 in a form
 * nothing here reads. Compared as UTC, because an offset can move a moment past either end, and up
 * to the last microsecond, because PostgreSQL rounds a longer fraction up into the next year.
 */
const FIRST_INSTANT = parseInstant('0001-01-01T00:00:00Z');
const LAST_INSTANT = parseInstant('9999-12-31T23:59:59.999999Z');

const isStorableInstant = (value: Temporal.Instant): boolean =>
  Temporal.Instant.compare(value, FIRST_INSTANT) >= 0 &&
  Temporal.Instant.compare(value, LAST_INSTANT) <= 0;

const parseWith =
  <T>(parse: (text: string) => T, message: string) =>
  (text: string, ctx: z.RefinementCtx): T => {
    try {
      return parse(text);
    } catch (error: unknown) {
      if (!(error instanceof DateTimeError)) throw error;
      ctx.addIssue({ code: 'custom', message });
      return z.NEVER;
    }
  };

/** `*_at`: ISO 8601 with a mandatory offset (`Z` or `±HH:MM`), years 0001–9999 → `Temporal.Instant`. */
export const instantField = z
  .string()
  .transform(
    parseWith<Temporal.Instant>(
      parseInstant,
      `Must be an ISO 8601 date-time with a UTC offset, e.g. ${INSTANT_EXAMPLE}`,
    ),
  )
  .refine(
    isStorableInstant,
    `Must be between ${FIRST_INSTANT.toString()} and ${LAST_INSTANT.toString()}`,
  )
  .meta({ type: 'string', format: 'date-time', example: INSTANT_EXAMPLE });

/** `*_date`: exactly `YYYY-MM-DD`, years 0001–9999 → `Temporal.PlainDate`. */
export const calendarDateField = z
  .string()
  .transform(
    parseWith<Temporal.PlainDate>(parseCalendarDate, 'Must be a calendar date as YYYY-MM-DD'),
  )
  .refine((date) => date.year >= 1, 'Must be between 0001-01-01 and 9999-12-31')
  .meta({ type: 'string', format: 'date', example: '2026-10-05' });

/** `*_timezone`: an IANA zone name (`Asia/Jakarta`, `UTC`); fixed offsets are rejected. */
export const timeZoneField = z
  .string()
  .refine(isValidTimeZone, 'Must be an IANA time zone, e.g. Asia/Jakarta')
  .meta({ example: 'Asia/Jakarta' });
