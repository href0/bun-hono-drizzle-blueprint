import type { z } from 'zod';

/**
 * The built-in validation messages (D92): the wording of Zod 3, which clients of the API already
 * see in `error.details[].message`. Given to every parse of input (`validate()`, `parseEnv()`), not
 * installed globally with `z.config()`: schemas a project parses itself keep the wording of Zod.
 * A message written in a schema always wins. Undefined = the wording of Zod for that issue.
 *
 * It lives here because both the configuration and the core layer need it, and the configuration
 * may import neither `core` nor `utils`.
 */

/** Formats Zod 3 named differently, or not `Invalid <format>`. */
const FORMAT_NAMES: ReadonlyMap<string, string> = new Map([
  ['guid', 'uuid'],
  ['uuid', 'uuid'],
  ['email', 'email'],
  ['url', 'url'],
  ['ipv4', 'ip'],
  ['ipv6', 'ip'],
  ['cidrv4', 'cidr'],
  ['cidrv6', 'cidr'],
  ['datetime', 'datetime'],
  ['date', 'date'],
  ['time', 'time'],
  ['duration', 'duration'],
  ['base64', 'base64'],
  ['base64url', 'base64url'],
  ['jwt', 'jwt'],
  ['emoji', 'emoji'],
  ['nanoid', 'nanoid'],
  ['cuid2', 'cuid2'],
  ['ulid', 'ulid'],
]);

/** The name of a type as Zod 3 wrote it. */
export const expectedType = (expected: string): string => {
  if (expected === 'int') return 'integer';
  return expected === 'record' ? 'object' : expected;
};

const receivedType = (input: unknown): string => {
  if (input === null) return 'null';
  if (Array.isArray(input)) return 'array';
  if (Number.isNaN(input)) return 'nan';
  if (input === Infinity || input === -Infinity) return 'infinity';
  return typeof input;
};

const typeMessage = (issue: z.core.$ZodRawIssue<z.core.$ZodIssueInvalidType>): string => {
  if (issue.input === undefined) return 'Required';
  if (issue.expected === 'date' && issue.input instanceof Date) return 'Invalid date';
  const received = issue.expected === 'int' ? 'float' : receivedType(issue.input);
  return `Expected ${expectedType(issue.expected)}, received ${received}`;
};

const sizeMessage = (
  origin: string,
  bound: { limit: number | bigint; small: boolean; inclusive: boolean; exact: boolean },
): string | undefined => {
  const limit = String(bound.limit);
  if (origin === 'number' || origin === 'int' || origin === 'bigint') {
    const side = bound.small ? 'greater' : 'less';
    return `Number must be ${side} than ${bound.inclusive ? 'or equal to ' : ''}${limit}`;
  }
  const side = bound.small ? 'at least' : 'at most';
  const amount = `${bound.exact ? 'exactly' : side} ${limit}`;
  if (origin === 'string') return `String must contain ${amount} character(s)`;
  if (origin === 'array') return `Array must contain ${amount} element(s)`;
  return undefined;
};

const valueMessage = (issue: z.core.$ZodRawIssue<z.core.$ZodIssueInvalidValue>): string => {
  const [only, ...others] = issue.values;
  if (others.length === 0) {
    const literal = typeof only === 'string' ? JSON.stringify(only) : String(only);
    return `Invalid literal value, expected ${literal}`;
  }
  if (issue.input === undefined) return 'Required';
  // Unlike Zod 3 the refused value is not quoted: it may be a secret typed into the wrong field.
  return `Invalid enum value. Expected ${issue.values.map((value) => `'${String(value)}'`).join(' | ')}`;
};

const formatMessage = (format: string): string | undefined => {
  if (format === 'regex') return 'Invalid';
  const name = FORMAT_NAMES.get(format);
  return name === undefined ? undefined : `Invalid ${name}`;
};

export const builtInMessage = (issue: z.core.$ZodRawIssue): string | undefined => {
  switch (issue.code) {
    case 'invalid_type':
      return typeMessage(issue);
    case 'too_small':
      return sizeMessage(issue.origin, {
        limit: issue.minimum,
        small: true,
        inclusive: issue.inclusive === true,
        exact: issue.exact === true,
      });
    case 'too_big':
      return sizeMessage(issue.origin, {
        limit: issue.maximum,
        small: false,
        inclusive: issue.inclusive === true,
        exact: issue.exact === true,
      });
    case 'invalid_value':
      return valueMessage(issue);
    case 'invalid_format':
      return formatMessage(issue.format);
    case 'unrecognized_keys':
      return `Unrecognized key(s) in object: ${issue.keys.map((key) => `'${key}'`).join(', ')}`;
    case 'not_multiple_of':
      return `Number must be a multiple of ${String(issue.divisor)}`;
    default:
      return undefined;
  }
};
