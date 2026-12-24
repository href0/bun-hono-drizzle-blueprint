/**
 * Exact decimals (D113, D114): money, rates and quantities are text (`"12.50"`) in TypeScript, in
 * JSON and between the driver and PostgreSQL's `numeric`. A JavaScript number cannot hold them:
 * `0.1 + 0.2` is not `0.3`, and above 2^53 even whole numbers change.
 *
 * Totals belong in SQL. What the application adds or compares itself goes through this file, never
 * through `Number()`. There is no multiplication or division: they need a rounding rule, and which
 * one is a business decision.
 */

/** The size of a `numeric(precision, scale)` column: all digits, and those after the point. */
export interface DecimalSize {
  precision: number;
  scale: number;
}

export type DecimalErrorReason = 'INVALID_DECIMAL' | 'TOO_MANY_DECIMALS' | 'TOO_LARGE';

/** Text that is no decimal, or does not fit its column without rounding. */
export class DecimalError extends Error {
  constructor(
    readonly reason: DecimalErrorReason,
    message: string,
  ) {
    super(message);
    this.name = 'DecimalError';
  }
}

interface DecimalParts {
  negative: boolean;
  whole: string;
  fraction: string;
}

/** Digits with an optional sign and fraction: no exponent, no thousands separator, no `NaN`. */
const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

const partsOf = (text: string): DecimalParts => {
  const match = DECIMAL.exec(text);
  if (!match) throw new DecimalError('INVALID_DECIMAL', 'not a decimal such as 12.50');
  const [, sign, whole = '', fraction = ''] = match;
  return { negative: sign === '-', whole, fraction };
};

/** The value in units of its last decimal: `12.5` at scale 2 is `1250n`. */
const toUnits = ({ negative, whole, fraction }: DecimalParts, scale: number): bigint => {
  const units = BigInt(whole + fraction.padEnd(scale, '0'));
  return negative ? -units : units;
};

const fromUnits = (units: bigint, scale: number): string => {
  const digits = (units < 0n ? -units : units).toString().padStart(scale + 1, '0');
  const sign = units < 0n ? '-' : '';
  const point = digits.length - scale;
  return scale === 0
    ? `${sign}${digits}`
    : `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
};

/** Digits a column of this size holds before the point. */
export const wholeDigits = ({ precision, scale }: DecimalSize): number => precision - scale;

/**
 * The one spelling of a value in a column of this size: exactly `scale` decimals, no leading zeros,
 * no `-0` (`12.5` and `12.500` → `12.50`), as PostgreSQL returns it. What does not fit is refused:
 * PostgreSQL itself would round the extra decimals away without a word.
 */
export const normalizeDecimal = (text: string, size: DecimalSize): string => {
  const parts = partsOf(text);
  // Zeros past the scale lose nothing: a total of four decimals still fits a column of two.
  if (/[1-9]/.test(parts.fraction.slice(size.scale))) {
    throw new DecimalError('TOO_MANY_DECIMALS', `more than ${String(size.scale)} decimals`);
  }
  if (parts.whole.replace(/^0+/, '').length > wholeDigits(size)) {
    throw new DecimalError(
      'TOO_LARGE',
      `more than ${String(wholeDigits(size))} digits before the point`,
    );
  }
  const fraction = parts.fraction.slice(0, size.scale);
  return fromUnits(toUnits({ ...parts, fraction }, size.scale), size.scale);
};

/** The exact sum, with as many decimals as the longest value has; `0` for none. */
export const sumDecimals = (values: readonly string[]): string => {
  const parts = values.map(partsOf);
  // Not Math.max(...): a spread of very many values overflows the stack.
  const scale = parts.reduce((longest, { fraction }) => Math.max(longest, fraction.length), 0);
  return fromUnits(
    parts.reduce((total, value) => total + toUnits(value, scale), 0n),
    scale,
  );
};

/** Negative, zero or positive, like a sort callback; `12.5` equals `12.50`. */
export const compareDecimals = (left: string, right: string): -1 | 0 | 1 => {
  const [a, b] = [partsOf(left), partsOf(right)];
  const scale = Math.max(a.fraction.length, b.fraction.length);
  const [first, second] = [toUnits(a, scale), toUnits(b, scale)];
  if (first === second) return 0;
  return first < second ? -1 : 1;
};
