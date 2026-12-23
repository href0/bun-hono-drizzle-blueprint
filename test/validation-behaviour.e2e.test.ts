import { describe, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { z } from 'zod';
import { uuidChildParamSchema, uuidParamSchema } from '../src/core/dto/common.dto';
import { globalErrorHandler } from '../src/core/middlewares/error-handler';
import { getValidatedParams, validate } from '../src/core/middlewares/validate';
import { createTestApp } from './helpers/authorized-app';
import { idSetField } from '../src/modules/rbac/rbac-replace.dto';
import { userListQuerySchema } from '../src/modules/users/users.dto';

/**
 * What a client sees of the validation library: the built-in messages in `details[]`, which UUIDs
 * are accepted and how many errors one answer reports. Clients may rely on these, and an upgrade of
 * the library can change them without any type error (D92, D93, D96).
 */

interface Detail {
  field: string;
  message: string;
}

const detailsOf = async (res: Response): Promise<Detail[]> => {
  expect(res.status).toBe(400);
  return ((await res.json()) as { error: { details: Detail[] } }).error.details;
};

const newApp = (): Hono => {
  const app = new Hono();
  app.onError(globalErrorHandler);
  return app;
};

/** The details `validate()` answers with when `value` is sent as the body field `f`. */
const refuse = (field: z.ZodType, value: unknown): Promise<Detail[]> => {
  const app = newApp();
  app.post('/', validate({ body: z.object({ f: field }) }), (c) => c.json({}));
  return Promise.resolve(
    app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ f: value }),
    }),
  ).then(detailsOf);
};

/** `undefined` = the field is not sent (JSON has no undefined). */
const MESSAGES: readonly (readonly [string, z.ZodType, unknown, string])[] = [
  ['a missing string', z.string(), undefined, 'Required'],
  ['a missing number', z.number(), undefined, 'Required'],
  ['a missing array', z.array(z.string()), undefined, 'Required'],
  ['a missing object', z.object({}), undefined, 'Required'],
  ['a missing enum', z.enum(['a', 'b']), undefined, 'Required'],
  ['null for a string', z.string(), null, 'Expected string, received null'],
  ['a number for a string', z.string(), 5, 'Expected string, received number'],
  ['an array for a string', z.string(), [], 'Expected string, received array'],
  ['a string for a number', z.number(), '5', 'Expected number, received string'],
  ['a string for a boolean', z.boolean(), 'yes', 'Expected boolean, received string'],
  ['a string for an array', z.array(z.string()), 'x', 'Expected array, received string'],
  ['a string for an object', z.object({}), 'x', 'Expected object, received string'],
  [
    'a number for a dictionary',
    z.record(z.string(), z.string()),
    1,
    'Expected object, received number',
  ],
  ['text that is no number', z.coerce.number(), 'abc', 'Expected number, received nan'],
  ['a fraction for an integer', z.number().int(), 1.5, 'Expected integer, received float'],
  ['a short string', z.string().min(3), 'a', 'String must contain at least 3 character(s)'],
  ['a long string', z.string().max(1), 'ab', 'String must contain at most 1 character(s)'],
  ['a wrong length', z.string().length(3), 'a', 'String must contain exactly 3 character(s)'],
  ['a pattern', z.string().regex(/^a$/), 'b', 'Invalid'],
  ['zero for a positive number', z.number().positive(), 0, 'Number must be greater than 0'],
  ['under a minimum', z.number().min(1), 0, 'Number must be greater than or equal to 1'],
  ['not under a limit', z.number().lt(5), 5, 'Number must be less than 5'],
  ['over a maximum', z.number().max(5), 6, 'Number must be less than or equal to 5'],
  ['a wrong step', z.number().multipleOf(5), 6, 'Number must be a multiple of 5'],
  ['a short list', z.array(z.string()).min(1), [], 'Array must contain at least 1 element(s)'],
  [
    'a long list',
    z.array(z.string()).max(1),
    ['a', 'b'],
    'Array must contain at most 1 element(s)',
  ],
  ['another literal', z.literal('a'), 'b', 'Invalid literal value, expected "a"'],
  ['no variant of a union', z.union([z.string(), z.number()]), true, 'Invalid input'],
  ['an unknown key', z.strictObject({}), { b: 1 }, "Unrecognized key(s) in object: 'b'"],
];

describe('built-in validation messages (D92)', () => {
  it.each(MESSAGES)('%s', async (_name, field, value, message) => {
    expect(await refuse(field, value)).toEqual([{ field: 'f', message }]);
  });

  it('a value outside an enum names the allowed ones', async () => {
    const [detail] = await refuse(z.enum(['a', 'b']), 'c');
    // Not compared to the end: whether the refused value is quoted is not part of the contract.
    expect(detail.message).toStartWith("Invalid enum value. Expected 'a' | 'b'");
  });

  it('a malformed id in a list is named by its index', async () => {
    expect(await refuse(idSetField, ['x'])).toEqual([{ field: 'f.0', message: 'Invalid uuid' }]);
  });

  it("a schema's own message wins over the built-in one", async () => {
    expect(await refuse(z.string().min(1, 'Name is required'), '')).toEqual([
      { field: 'f', message: 'Name is required' },
    ]);
  });
});

describe('UUIDs (D93)', () => {
  /** PostgreSQL stores all of them; the first two have no RFC 9562 version or variant. */
  const ACCEPTED = [
    '11111111-1111-1111-1111-111111111111',
    '6f9619ff-8b86-d011-b42d-00c04fc964ff',
    '00000000-0000-0000-0000-000000000000',
    '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e',
    'A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11',
  ];
  const app = newApp();
  app.get('/:id', validate({ params: uuidParamSchema }), (c) => c.json(getValidatedParams(c)));

  it.each(ACCEPTED)('%s is accepted in a path and in a body', async (id) => {
    const res = await app.request(`/${id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id });
    expect(uuidChildParamSchema.safeParse({ id, childId: id }).success).toBe(true);
    expect(idSetField.safeParse([id]).success).toBe(true);
  });

  it.each(['x', '1111111111111111111111111111111g', '11111111-1111-1111-1111-1111111111112'])(
    '%s is refused',
    async (id) => {
      expect(await detailsOf(await app.request(`/${id}`))).toEqual([
        { field: 'id', message: 'Invalid UUID format' },
      ]);
    },
  );
});

describe('a list query with several mistakes', () => {
  it('reports the unknown parameter and the wrong value in one answer', async () => {
    const app = newApp();
    app.get('/', validate({ query: userListQuerySchema }), (c) => c.json({}));

    expect(await detailsOf(await app.request('/?sotr=email&page=0'))).toEqual([
      { field: 'sotr', message: 'Unknown query parameter' },
      { field: 'page', message: 'Number must be greater than 0' },
    ]);
  });
});

describe('the size of an answer (D96)', () => {
  /** What anyone can send without logging in, each refused for its keys. */
  const REFUSED: readonly (readonly [string, string])[] = [
    [
      'thousands of wrong keys',
      JSON.stringify(
        Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`aB${String(i)}`, 1])),
      ),
    ],
    ['wrong keys nested in each other', '{"A":'.repeat(2000) + '1' + '}'.repeat(2000)],
    [
      'wrong keys under a very long one',
      JSON.stringify({
        ['a'.repeat(20_000)]: Object.fromEntries(
          Array.from({ length: 200 }, (_, i) => [`B${String(i)}`, 1]),
        ),
      }),
    ],
  ];

  it.each(REFUSED)('%s: 100 details, each naming a short field', async (_name, body) => {
    const res = await createTestApp().request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    const details = await detailsOf(res);

    expect(details).toHaveLength(100);
    expect(Math.max(...details.map(({ field }) => field.length))).toBeLessThanOrEqual(201);
  });

  it('a dictionary with thousands of wrong values: the first 100, named as sent', async () => {
    const values = Object.fromEntries(
      Array.from({ length: 5000 }, (_, i) => [`k${String(i)}`, 'x']),
    );
    const details = await refuse(z.record(z.string(), z.number()), values);

    expect(details).toHaveLength(100);
    expect(details[0]).toEqual({ field: 'f.k0', message: 'Expected number, received string' });
  });

  it('a field name over 200 characters is cut and marked', async () => {
    const [detail] = await refuse(z.record(z.string(), z.number()), { ['a'.repeat(300)]: 'x' });

    expect(detail.field).toBe(`f.${'a'.repeat(198)}…`);
  });
});
