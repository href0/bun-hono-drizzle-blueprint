import { describe, expect, it } from 'bun:test';
import { Temporal } from 'temporal-polyfill';
import { cellsOf, inertText, type SpreadsheetColumn } from './cells';

type Row = Record<string, unknown>;
const one = (column: Omit<SpreadsheetColumn<Row>, 'header' | 'value'>, value: unknown) =>
  cellsOf(
    { value },
    [{ header: 'h', value: (row: Row) => row.value, ...column } as SpreadsheetColumn<Row>],
    'Asia/Jakarta',
  )[0];

describe('cells of an export', () => {
  it('a decimal (R99) is a number while 15 digits hold it exactly, text beyond', () => {
    expect(one({ kind: 'decimal' }, '1234567890123.45')).toEqual({
      kind: 'number',
      value: 1234567890123.45,
      text: '1234567890123.45',
    });
    expect(one({ kind: 'decimal' }, '0.000000000000001234')).toMatchObject({ kind: 'number' });
    expect(one({ kind: 'decimal' }, '12345678901234.567')).toEqual({
      kind: 'digits',
      value: '12345678901234.567',
    });
    expect(one({ kind: 'decimal' }, '-1234567890123456.5')).toEqual({
      kind: 'digits',
      value: '-1234567890123456.5',
    });
    expect(one({ kind: 'decimal' }, '-10.50')).toMatchObject({
      kind: 'number',
      value: -10.5,
      text: '-10.50',
    });
  });

  it('a decimal that is not a plain number is text, never a formula or a column of its own', () => {
    for (const text of ['=1+1', '1,5', 'NaN', '-Infinity', '1e5']) {
      expect(one({ kind: 'decimal' }, text)).toEqual({ kind: 'text', value: text });
    }
  });

  it('an integer above 15 digits is text: Excel would round it', () => {
    expect(one({ kind: 'integer' }, 123_456_789_012_345)).toMatchObject({ kind: 'number' });
    expect(one({ kind: 'integer' }, 1_234_567_890_123_456)).toEqual({
      kind: 'digits',
      value: '1234567890123456',
    });
    expect(one({ kind: 'integer' }, Number.NaN)).toEqual({ kind: 'empty' });
  });

  it('an instant is the wall-clock time of the zone asked for, to the second', () => {
    const cell = one({ kind: 'instant' }, Temporal.Instant.from('2026-12-31T17:30:05.999Z'));
    expect(cell).toMatchObject({ kind: 'datetime', dateOnly: false });
    expect(cell.kind === 'datetime' && cell.wallClock.toString()).toBe('2027-01-01T00:30:05');
  });

  it('a calendar date stays the same day, and nothing is empty', () => {
    const cell = one({ kind: 'date' }, Temporal.PlainDate.from('2027-02-28'));
    expect(cell.kind === 'datetime' && [cell.wallClock.toString(), cell.dateOnly]).toEqual([
      '2027-02-28T00:00:00',
      true,
    ]);
    expect(one({ kind: 'text' }, null)).toEqual({ kind: 'empty' });
    expect(one({ kind: 'boolean' }, undefined)).toEqual({ kind: 'empty' });
    expect(one({ kind: 'boolean' }, false)).toEqual({ kind: 'boolean', value: false });
  });

  it('a text a spreadsheet would run gets a quote in front', () => {
    for (const text of ['=HYPERLINK("x")', '+1', '-1', '@SUM(A1)', '\tx', '\rx']) {
      expect(inertText(text)).toBe(`'${text}`);
    }
    for (const text of ['a=b', '1+1', '', 'Tugas']) expect(inertText(text)).toBe(text);
  });
});
