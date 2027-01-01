import { describe, expect, it } from 'bun:test';
import { convertCell } from './import-cells';

const date = (iso: string) => ({ date: iso });

const valueOf = (...args: Parameters<typeof convertCell>): unknown => {
  const converted = convertCell(...args);
  return 'value' in converted ? converted.value : `problem: ${converted.problem.en}`;
};

describe('convertCell: a cell as a JSON body would hold its field', () => {
  it('an empty cell is no value, whatever the kind: the schema says whether it is required', () => {
    for (const kind of ['text', 'integer', 'decimal', 'boolean', 'date', 'instant'] as const) {
      expect(valueOf(kind, null, 'UTC')).toBeUndefined();
      expect(valueOf(kind, '   ', 'UTC')).toBeUndefined();
    }
  });

  it('text: what Excel made of it is undone', () => {
    expect(valueOf('text', '  Tugas A ', 'UTC')).toBe('Tugas A');
    expect(valueOf('text', 12345, 'UTC')).toBe('12345');
    expect(valueOf('text', 0.1, 'UTC')).toBe('0.1');
    expect(valueOf('text', 1e-7, 'UTC')).toBe('0.0000001');
    // Tiny numbers keep their digits: no `0`, no `-0`, nothing cut after 20 decimals.
    expect(valueOf('text', 1e-21, 'UTC')).toBe('0.000000000000000000001');
    expect(valueOf('text', -1.25e-21, 'UTC')).toBe('-0.00000000000000000000125');
    expect(valueOf('text', 1.234e-19, 'UTC')).toBe('0.0000000000000000001234');
    expect(Number(valueOf('text', 1.234e-19, 'UTC'))).toBe(1.234e-19);
    expect(valueOf('text', 2 ** 60, 'UTC')).toBe('1152921504606846976');
    expect(valueOf('text', true, 'UTC')).toBe('TRUE');
    expect(valueOf('text', date('2026-02-03T00:00:00.000Z'), 'UTC')).toBe('2026-02-03');
    expect(valueOf('text', date('2026-02-03T08:30:00.000Z'), 'UTC')).toBe('2026-02-03 08:30:00');
  });

  it('integer: a whole number, from a number or its text', () => {
    expect(valueOf('integer', 42, 'UTC')).toBe(42);
    expect(valueOf('integer', ' -7 ', 'UTC')).toBe(-7);
    for (const wrong of [1.5, '1.5', 'dua', 2 ** 60, '99999999999999999999', true]) {
      expect(valueOf('integer', wrong, 'UTC')).toBe('problem: must be a whole number');
    }
  });

  it('decimal: the exact text (R99), never a float', () => {
    expect(valueOf('decimal', 12.5, 'UTC')).toBe('12.5');
    expect(valueOf('decimal', '0012.50', 'UTC')).toBe('0012.50');
    expect(valueOf('decimal', '-3', 'UTC')).toBe('-3');
    expect(valueOf('decimal', -1e-21, 'UTC')).toBe('-0.000000000000000000001');
    for (const wrong of ['1,5', '=1+1', 'NaN', '1e5', false]) {
      expect(valueOf('decimal', wrong, 'UTC')).toBe('problem: must be a number like 12.50');
    }
  });

  it('boolean: TRUE or FALSE, in any case, or 1 and 0', () => {
    expect(valueOf('boolean', true, 'UTC')).toBe(true);
    expect(valueOf('boolean', 'false', 'UTC')).toBe(false);
    expect(valueOf('boolean', 1, 'UTC')).toBe(true);
    expect(valueOf('boolean', 0, 'UTC')).toBe(false);
    expect(valueOf('boolean', 'ya', 'UTC')).toBe('problem: must be TRUE or FALSE');
  });

  it('date: a date cell or YYYY-MM-DD, as its calendar day', () => {
    expect(valueOf('date', date('2026-12-31T00:00:00.000Z'), 'Asia/Jakarta')).toBe('2026-12-31');
    expect(valueOf('date', '2026-02-03', 'UTC')).toBe('2026-02-03');
    for (const wrong of ['03/02/2026', 46000, 'besok']) {
      expect(valueOf('date', wrong, 'UTC')).toBe('problem: must be a date (YYYY-MM-DD)');
    }
  });

  it('instant: a wall-clock time in the zone of the import, or ISO text with its offset', () => {
    // Excel has no zones: 08:30 in the cell is 08:30 in Jakarta.
    expect(valueOf('instant', date('2026-02-03T08:30:00.000Z'), 'Asia/Jakarta')).toBe(
      '2026-02-03T01:30:00.000Z',
    );
    expect(valueOf('instant', '2026-02-03T08:30:00+07:00', 'UTC')).toBe('2026-02-03T01:30:00.000Z');
    expect(valueOf('instant', '2026-02-03 08:30', 'UTC')).toBe(
      'problem: must be a date and time, or an ISO 8601 instant with its offset',
    );
    expect(valueOf('instant', 46000, 'UTC')).toStartWith('problem:');
    // 02:30 does not exist in New York on that day: the clocks jump from 02:00 to 03:00.
    expect(valueOf('instant', date('2026-03-08T02:30:00.000Z'), 'America/New_York')).toStartWith(
      'problem: that time does not exist',
    );
  });
});
