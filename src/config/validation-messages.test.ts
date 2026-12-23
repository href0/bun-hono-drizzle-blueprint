import { describe, expect, it } from 'bun:test';
import { z } from 'zod';
import { builtInMessage } from './validation-messages';

/** What clients see over HTTP is locked in `test/validation-behaviour.e2e.test.ts`. */
const messageOf = (schema: z.ZodType, input: unknown): string | undefined =>
  schema.safeParse(input, { error: builtInMessage }).error?.issues.at(0)?.message;

describe('builtInMessage', () => {
  it.each([
    ['a date that is none', z.date(), new Date('x'), 'Invalid date'],
    ['infinity', z.number(), Infinity, 'Expected number, received infinity'],
    ['minus infinity', z.number(), -Infinity, 'Expected number, received infinity'],
    ['a small bigint', z.bigint().min(5n), 1n, 'Number must be greater than or equal to 5'],
    ['a numeric literal', z.literal(5), 6, 'Invalid literal value, expected 5'],
    ['a missing literal', z.literal('a'), undefined, 'Invalid literal value, expected "a"'],
    ['an email', z.email(), 'x', 'Invalid email'],
    ['a url', z.url(), 'x', 'Invalid url'],
    ['an ip', z.ipv4(), 'x', 'Invalid ip'],
    ['a date-time', z.iso.datetime(), 'x', 'Invalid datetime'],
  ] as const)('keeps the wording of Zod 3: %s', (_name, schema, input, message) => {
    expect(messageOf(schema, input)).toBe(message);
  });

  it('never quotes the refused value of an enum', () => {
    expect(messageOf(z.enum(['a', 'b']), 'hunter2')).toBe("Invalid enum value. Expected 'a' | 'b'");
  });

  it('leaves the rest to Zod', () => {
    for (const [schema, input] of [
      [z.string().startsWith('a'), 'b'],
      [z.set(z.string()).min(1), new Set()],
      [z.set(z.string()).max(0), new Set(['a'])],
      [z.union([z.string(), z.number()]), true],
    ] as const) {
      const own = schema.safeParse(input).error?.issues.at(0)?.message;
      expect(own).toBeString();
      expect(messageOf(schema, input)).toBe(own);
    }
  });

  it('gives way to the message of a schema', () => {
    expect(messageOf(z.string().min(1, 'Name is required'), '')).toBe('Name is required');
  });
});
