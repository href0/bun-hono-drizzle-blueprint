import type { z } from 'zod';

/** `.int()` refuses numbers a double cannot hold exactly; that is no limit of ours to document. */
const SAFE_INTEGERS: ReadonlySet<unknown> = new Set([
  Number.MAX_SAFE_INTEGER,
  Number.MIN_SAFE_INTEGER,
]);

/** `{ type: 'string' }` without any other constraint. */
const isAnyString = (schema: z.core.JSONSchema._JSONSchema | undefined): boolean =>
  typeof schema === 'object' && schema.type === 'string' && Object.keys(schema).length === 1;

/** String checks that are a pattern, not a format; every other one names a format (`email`, `guid`). */
const PATTERN_CHECKS: ReadonlySet<string> = new Set([
  'regex',
  'includes',
  'starts_with',
  'ends_with',
  'lowercase',
  'uppercase',
]);

/** Formats whose JSON Schema keyword is not their Zod name. */
const FORMAT_KEYWORDS: ReadonlyMap<string, string> = new Map([
  ['guid', 'uuid'],
  ['url', 'uri'],
  ['datetime', 'date-time'],
]);

type StringFormat = z.core.$ZodCheckStringFormatDef & {
  local?: boolean;
  precision?: number | null;
};

const isStringFormat = (def: object): def is StringFormat =>
  'check' in def && def.check === 'string_format';

/** Times whose text is wider or narrower than the keyword: Zod states them by their pattern only. */
const hasNoKeyword = ({ format, local, precision }: StringFormat): boolean =>
  format === 'time' || local === true || precision === -1;

/**
 * A format keeps its name and only the patterns the schema adds to it. Zod writes the last check as
 * the format, so `z.email().regex(…)` would lose `email` and show the pattern Zod checks it with.
 */
const describeString = (def: z.core.$ZodStringDef, json: z.core.JSONSchema.BaseSchema): void => {
  const checks = [def, ...(def.checks ?? []).map((check) => check._zod.def)].filter(isStringFormat);
  if (json.format !== undefined && PATTERN_CHECKS.has(json.format)) delete json.format;

  const named = checks.find(({ format }) => !PATTERN_CHECKS.has(format));
  if (named === undefined || hasNoKeyword(named)) return;
  json.format ??= FORMAT_KEYWORDS.get(named.format) ?? named.format;
  delete json.pattern;

  const own = checks.flatMap(({ format, pattern }) =>
    PATTERN_CHECKS.has(format) && pattern ? [{ pattern: pattern.source }] : [],
  );
  if (own.length === 0) return;
  delete json.allOf;
  Object.assign(json, own.length === 1 ? own[0] : { allOf: own });
};

/** `X | null` as one schema: two types, and `null` among the values when they are listed. */
const describeNullable = (json: z.core.JSONSchema.BaseSchema): void => {
  const value = json.anyOf?.at(0);
  if (typeof value?.type !== 'string') return;
  const { const: only, enum: listed = only === undefined ? undefined : [only], ...rest } = value;
  delete json.anyOf;
  Object.assign(json, rest, { type: [value.type, 'null'] });
  if (listed !== undefined) json.enum = [...listed, null];
};

type Override = NonNullable<z.core.ToJSONSchemaParams['override']>;

/**
 * Writes a schema the way the API contract states it (D91), so that a version of Zod that words
 * JSON Schema differently does not show up as a change of the API:
 *
 * - objects say `additionalProperties` only when the schema decides about unknown keys;
 * - a dictionary does not repeat that its keys are strings (every JSON key is);
 * - a `format` stands without the pattern Zod checks it with, next to the patterns of the schema;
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
  if (def.type === 'string') describeString(def, jsonSchema);
  if (SAFE_INTEGERS.has(jsonSchema.minimum)) delete jsonSchema.minimum;
  if (SAFE_INTEGERS.has(jsonSchema.maximum)) delete jsonSchema.maximum;
  if (def.type === 'nullable') describeNullable(jsonSchema);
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
