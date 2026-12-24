import { describe, expect, it } from 'bun:test';
import { z } from 'zod';
import { jsonSchemaOptions } from '../openapi/json-schema';
import { decimalField } from './decimal.dto';

const schema = z.object({
  amount: decimalField({ precision: 5, scale: 2, min: '0' }),
  correction: decimalField({ precision: 5, scale: 2 }).nullable().optional(),
});

const messageFor = (amount: unknown): string | undefined =>
  schema.safeParse({ amount }).error?.issues.map((issue) => issue.message)[0];

describe('decimalField', () => {
  it('returns the text with the decimals of its column', () => {
    expect(schema.parse({ amount: '12.5' })).toEqual({ amount: '12.50' });
    expect(schema.parse({ amount: '0', correction: '-3' })).toEqual({
      amount: '0.00',
      correction: '-3.00',
    });
    expect(schema.parse({ amount: '-0', correction: null }).correction).toBeNull();
  });

  it('refuses a JSON number: it may have changed before it could be checked', () => {
    expect(messageFor(12.5)).toBeDefined();
  });

  it('says what is wrong without repeating the value', () => {
    expect(messageFor('1e2')).toBe('Must be a decimal number as text, e.g. "125.00"');
    expect(messageFor('1.005')).toBe('Must have at most 2 digits after the decimal point');
    expect(messageFor('1000')).toBe('Must have at most 3 digits before the decimal point');
    expect(messageFor('-0.01')).toBe('Must be at least 0');
  });

  it('has an example that fits a column without digits before the point', () => {
    const field = decimalField({ precision: 2, scale: 2 });
    expect(field.safeParse('x').error?.issues[0]?.message).toContain('"0.00"');
  });

  it('gives an example its own minimum allows, and refuses a minimum that does not fit', () => {
    const field = decimalField({ precision: 15, scale: 2, min: '5000' });
    expect(field.safeParse('x').error?.issues[0]?.message).toContain('"5000.00"');
    expect(field.parse('5000')).toBe('5000.00');
    expect(() => decimalField({ precision: 5, scale: 2, min: '0.' })).toThrow('not a decimal');
  });

  it('is documented as text in the format decimal, its limits in words', () => {
    expect(z.toJSONSchema(schema, jsonSchemaOptions('input'))).toMatchObject({
      properties: {
        amount: {
          type: 'string',
          format: 'decimal',
          description:
            'Exact decimal as text: at most 3 digits before the point and 2 after it, at least 0',
          example: '125.00',
        },
        correction: { type: ['string', 'null'], format: 'decimal' },
      },
      required: ['amount'],
    });
  });
});
