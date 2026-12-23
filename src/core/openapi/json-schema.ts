import type { z } from 'zod';

/** `.int()` refuses numbers a double cannot hold exactly; that is no limit of ours to document. */
const SAFE_INTEGERS: ReadonlySet<unknown> = new Set([
  Number.MAX_SAFE_INTEGER,
  Number.MIN_SAFE_INTEGER,
]);

/** `{ type: 'string' }` without any other constraint. */
const isAnyString = (schema: z.core.JSONSchema._JSONSchema | undefined): boolean =>
  typeof schema === 'object' && schema.type === 'string' && Object.keys(schema).length === 1;

type Override = NonNullable<z.core.ToJSONSchemaParams['override']>;

/**
 * Writes a schema the way the API contract states it (D91), so that a version of Zod that words
 * JSON Schema differently does not show up as a change of the API:
 *
 * - objects say `additionalProperties` only when the schema decides about unknown keys;
 * - a dictionary does not repeat that its keys are strings (every JSON key is);
 * - a `format` stands alone, without the pattern Zod checks it with;
 * - `X | null` is one schema with two types, not a union.
 */
const asContract: Override = ({ zodSchema, jsonSchema }) => {
  const { def } = zodSchema._zod;
  if (def.type === 'object') {
    if (def.catchall === undefined) delete jsonSchema.additionalProperties;
    else if (def.catchall._zod.def.type === 'unknown') jsonSchema.additionalProperties = true;
  }
  if (def.type === 'record' && isAnyString(jsonSchema.propertyNames)) {
    delete jsonSchema.propertyNames;
  }
  if (jsonSchema.format !== undefined) delete jsonSchema.pattern;
  if (SAFE_INTEGERS.has(jsonSchema.minimum)) delete jsonSchema.minimum;
  if (SAFE_INTEGERS.has(jsonSchema.maximum)) delete jsonSchema.maximum;
  if (def.type === 'nullable') {
    const value = jsonSchema.anyOf?.at(0);
    if (typeof value?.type === 'string') {
      delete jsonSchema.anyOf;
      Object.assign(jsonSchema, value, { type: [value.type, 'null'] });
    }
  }
};

/**
 * Options of every conversion of a Zod schema into the document. `input` = what a client sends,
 * `output` = what it receives. Types without a JSON form (a `Temporal` instance) are described by
 * their `.meta()`.
 */
export const jsonSchemaOptions = (io: 'input' | 'output'): z.core.ToJSONSchemaParams => ({
  io,
  unrepresentable: 'any',
  override: asContract,
});
