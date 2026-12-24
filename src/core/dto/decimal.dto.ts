import { z } from 'zod';
import {
  compareDecimals,
  DecimalError,
  normalizeDecimal,
  wholeDigits,
  type DecimalErrorReason,
  type DecimalSize,
} from '../../utils/decimal.util';

/** The size of the column the value goes to, and the smallest value allowed (`'0'`). */
export interface DecimalFieldOptions extends DecimalSize {
  min?: string;
}

const EXAMPLE_DIGITS = '1250';

const describe = ({ precision, scale, min }: DecimalFieldOptions): string =>
  [
    `Exact decimal as text: at most ${String(wholeDigits({ precision, scale }))} digits before the point and ${String(scale)} after it`,
    ...(min === undefined ? [] : [`at least ${min}`]),
  ].join(', ');

/** A value the field accepts: the usual example, or `min` when that is higher. */
const exampleOf = (size: DecimalSize, min: string | undefined): string => {
  const usual = normalizeDecimal(EXAMPLE_DIGITS.slice(0, wholeDigits(size)) || '0', size);
  return min !== undefined && compareDecimals(min, usual) > 0 ? min : usual;
};

/**
 * A decimal of a request (D113): text (`"12.5"`), returned with the decimals of its column
 * (`"12.50"`). A JSON number is refused, because it may have changed before anything could check it,
 * and so is a value the column would have to round. Give it the size the table declares; a `min`
 * that does not fit it throws here, when the schema is built.
 */
export const decimalField = (options: DecimalFieldOptions): z.ZodType<string, string> => {
  const { precision, scale, min } = options;
  const lowest = min === undefined ? undefined : normalizeDecimal(min, { precision, scale });
  const example = exampleOf({ precision, scale }, lowest);
  const messages: Record<DecimalErrorReason, string> = {
    INVALID_DECIMAL: `Must be a decimal number as text, e.g. "${example}"`,
    TOO_MANY_DECIMALS: `Must have at most ${String(scale)} digits after the decimal point`,
    TOO_LARGE: `Must have at most ${String(wholeDigits(options))} digits before the decimal point`,
  };

  return z
    .string()
    .transform((text, ctx): string => {
      try {
        const value = normalizeDecimal(text, { precision, scale });
        if (lowest === undefined || compareDecimals(value, lowest) >= 0) return value;
        ctx.addIssue({ code: 'custom', message: `Must be at least ${String(min)}` });
      } catch (error: unknown) {
        if (!(error instanceof DecimalError)) throw error;
        ctx.addIssue({ code: 'custom', message: messages[error.reason] });
      }
      return z.NEVER;
    })
    .meta({
      type: 'string',
      format: 'decimal',
      description: describe(options),
      example,
    });
};
