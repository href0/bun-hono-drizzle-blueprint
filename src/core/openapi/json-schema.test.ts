import { describe, expect, it } from 'bun:test';
import { z } from 'zod';
import { jsonSchemaOptions } from './json-schema';

const jsonOf = (schema: z.ZodType, io: 'input' | 'output' = 'output'): object => {
  const json = z.toJSONSchema(schema, jsonSchemaOptions(io));
  delete json.$schema;
  return json;
};

describe('jsonSchemaOptions', () => {
  it('mentions unknown keys only when the schema decides about them', () => {
    expect(jsonOf(z.object({}))).toEqual({ type: 'object', properties: {} });
    expect(jsonOf(z.strictObject({}))).toMatchObject({ additionalProperties: false });
    expect(jsonOf(z.looseObject({}))).toMatchObject({ additionalProperties: true });
    expect(jsonOf(z.record(z.string(), z.number()))).toMatchObject({
      additionalProperties: { type: 'number' },
    });
  });

  it('describes the keys of a dictionary only when they are constrained', () => {
    expect(jsonOf(z.record(z.string(), z.number()))).toEqual({
      type: 'object',
      additionalProperties: { type: 'number' },
    });
    expect(jsonOf(z.record(z.string().max(5), z.number()))).toMatchObject({
      propertyNames: { maxLength: 5 },
    });
  });

  it('writes a format without its pattern, and keeps a pattern of its own', () => {
    expect(jsonOf(z.guid())).toEqual({ type: 'string', format: 'uuid' });
    expect(jsonOf(z.email().max(9))).toEqual({ type: 'string', format: 'email', maxLength: 9 });
    expect(jsonOf(z.string().regex(/^a$/))).toEqual({ type: 'string', pattern: '^a$' });
  });

  it('keeps a format next to the patterns the schema adds to it', () => {
    const FORMATS: readonly (readonly [z.ZodType, string])[] = [
      [z.email().regex(/^a/), 'email'],
      [z.string().regex(/^a/).check(z.email()), 'email'],
      [z.guid().regex(/^a/), 'uuid'],
      [z.url().regex(/^a/), 'uri'],
      [z.iso.date().regex(/^a/), 'date'],
      [z.iso.datetime().regex(/^a/), 'date-time'],
    ];
    for (const [schema, format] of FORMATS) {
      expect(jsonOf(schema)).toEqual({ type: 'string', format, pattern: '^a' });
    }
    expect(jsonOf(z.email().regex(/^a/).endsWith('.id').max(9))).toEqual({
      type: 'string',
      format: 'email',
      maxLength: 9,
      allOf: [{ pattern: '^a' }, { pattern: '.*\\.id$' }],
    });
  });

  it('writes a check on the text as its pattern, never as a format', () => {
    expect(jsonOf(z.string().startsWith('ORD-'))).toEqual({ type: 'string', pattern: '^ORD-.*' });
    expect(jsonOf(z.string().endsWith('a'))).toEqual({ type: 'string', pattern: '.*a$' });
    expect(jsonOf(z.string().includes('a'))).toEqual({ type: 'string', pattern: 'a' });
    expect(jsonOf(z.string().lowercase())).toEqual({ type: 'string', pattern: '^[^A-Z]*$' });
    expect(jsonOf(z.string().uppercase())).toEqual({ type: 'string', pattern: '^[^a-z]*$' });
    expect(jsonOf(z.url().startsWith('https'))).toEqual({
      type: 'string',
      format: 'uri',
      pattern: '^https.*',
    });
  });

  it('states a time no format keyword fits by its pattern, and leaves .meta() alone', () => {
    for (const schema of [
      z.iso.time(),
      z.iso.datetime({ local: true }),
      z.iso.datetime({ precision: -1 }),
    ]) {
      expect(jsonOf(schema)).toHaveProperty('pattern');
      expect(jsonOf(schema)).not.toHaveProperty('format');
    }
    const documented = { format: 'phone', pattern: '^0' };
    expect(jsonOf(z.string().meta(documented))).toEqual({ type: 'string', ...documented });
  });

  it('leaves out the safe integer range, not a bound of the schema', () => {
    expect(jsonOf(z.number().int())).toEqual({ type: 'integer' });
    expect(jsonOf(z.number().int().min(1).max(5))).toEqual({
      type: 'integer',
      minimum: 1,
      maximum: 5,
    });
  });

  it('writes a nullable value as two types; a union and a nullable component stay as they are', () => {
    expect(jsonOf(z.string().max(5).nullable())).toEqual({
      type: ['string', 'null'],
      maxLength: 5,
    });
    expect(jsonOf(z.union([z.string().max(5), z.null()]))).toHaveProperty('anyOf');
    const shared = z.object({}).meta({ id: 'SharedThing' });
    expect(jsonOf(z.object({ a: shared.nullable() }))).toMatchObject({
      properties: { a: { anyOf: [{ $ref: '#/$defs/SharedThing' }, { type: 'null' }] } },
    });
  });

  it('lists null among the values of a nullable enum or literal', () => {
    expect(jsonOf(z.enum(['a', 'b']).nullable())).toEqual({
      type: ['string', 'null'],
      enum: ['a', 'b', null],
    });
    expect(jsonOf(z.literal('a').nullable())).toEqual({
      type: ['string', 'null'],
      enum: ['a', null],
    });
    expect(jsonOf(z.literal(1).nullable())).toEqual({ type: ['number', 'null'], enum: [1, null] });
    expect(jsonOf(z.literal('a'))).toEqual({ type: 'string', const: 'a' });
  });

  it('describes what a client sends or receives, and lets .meta() describe the rest', () => {
    const length = z.string().transform((text) => text.length);
    expect(jsonOf(length, 'input')).toEqual({ type: 'string' });
    expect(jsonOf(length.meta({ type: 'integer' }))).toEqual({ type: 'integer' });
  });
});
