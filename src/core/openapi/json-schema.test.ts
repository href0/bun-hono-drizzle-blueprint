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

  it('describes what a client sends or receives, and lets .meta() describe the rest', () => {
    const length = z.string().transform((text) => text.length);
    expect(jsonOf(length, 'input')).toEqual({ type: 'string' });
    expect(jsonOf(length.meta({ type: 'integer' }))).toEqual({ type: 'integer' });
  });
});
