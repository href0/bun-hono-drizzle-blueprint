import { describe, expect, it } from 'bun:test';
import {
  compareDecimals,
  DecimalError,
  normalizeDecimal,
  sumDecimals,
  type DecimalErrorReason,
} from './decimal.util';

const MONEY = { precision: 15, scale: 2 };

const reasonOf = (fn: () => unknown): DecimalErrorReason | undefined => {
  try {
    fn();
    return undefined;
  } catch (error) {
    if (!(error instanceof DecimalError)) throw error;
    return error.reason;
  }
};

describe('normalizeDecimal', () => {
  it('gives every value the one spelling PostgreSQL returns for the column', () => {
    for (const [text, stored] of [
      ['12', '12.00'],
      ['12.5', '12.50'],
      ['12.50', '12.50'],
      ['007.1', '7.10'],
      ['12.5000', '12.50'],
      ['0.05', '0.05'],
      ['-0.05', '-0.05'],
      ['-0', '0.00'],
      ['-0.00', '0.00'],
      ['9999999999999.99', '9999999999999.99'],
    ] as const) {
      expect([text, normalizeDecimal(text, MONEY)]).toEqual([text, stored]);
    }
    expect(normalizeDecimal('42', { precision: 3, scale: 0 })).toBe('42');
    expect(normalizeDecimal('0.12', { precision: 2, scale: 2 })).toBe('0.12');
  });

  it('refuses what the column would round or cannot hold', () => {
    expect(reasonOf(() => normalizeDecimal('0.005', MONEY))).toBe('TOO_MANY_DECIMALS');
    expect(reasonOf(() => normalizeDecimal('1.5', { precision: 3, scale: 0 }))).toBe(
      'TOO_MANY_DECIMALS',
    );
    expect(reasonOf(() => normalizeDecimal('10000000000000', MONEY))).toBe('TOO_LARGE');
    expect(reasonOf(() => normalizeDecimal('-10000000000000', MONEY))).toBe('TOO_LARGE');
    expect(reasonOf(() => normalizeDecimal('1', { precision: 2, scale: 2 }))).toBe('TOO_LARGE');
  });

  it('refuses text that is no plain decimal', () => {
    const texts = ['', ' ', ' 1', '1 ', '1\n', '1.', '.5', '+1', '1e3', '1,5', '0x1', 'NaN', '--1'];
    for (const text of texts) {
      expect([text, reasonOf(() => normalizeDecimal(text, MONEY))]).toEqual([
        text,
        'INVALID_DECIMAL',
      ]);
    }
  });
});

describe('sumDecimals', () => {
  it('is exact where JavaScript numbers are not', () => {
    expect(sumDecimals(['0.1', '0.2'])).toBe('0.3');
    expect(sumDecimals(['9007199254740993.01', '0.01'])).toBe('9007199254740993.02');
  });

  it('keeps the decimals of the longest value and the sign', () => {
    expect(sumDecimals(['1.5', '2.25', '-4'])).toBe('-0.25');
    expect(sumDecimals(['1.50', '-1.5'])).toBe('0.00');
    expect(sumDecimals([])).toBe('0');
  });

  it('takes as many values as there are', () => {
    expect(sumDecimals(new Array<string>(1_000_000).fill('0.1'))).toBe('100000.0');
  });

  it('refuses a value that is no decimal', () => {
    expect(reasonOf(() => sumDecimals(['1', 'x']))).toBe('INVALID_DECIMAL');
  });
});

describe('compareDecimals', () => {
  it('compares by value, not by text', () => {
    expect(compareDecimals('12.5', '12.50')).toBe(0);
    expect(compareDecimals('9', '10')).toBe(-1);
    expect(compareDecimals('-9', '-10')).toBe(1);
    expect(compareDecimals('9007199254740993.01', '9007199254740993')).toBe(1);
  });
});
