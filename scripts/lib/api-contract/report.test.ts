import { describe, expect, it } from 'bun:test';
import { compare } from './compare';
import { flatten } from './flatten';
import { formatReport, SHARED_OPERATIONS } from './report';

type Json = Record<string, unknown>;

/** Operations that share one error envelope and one header; only the first documents the code. */
const contract = (
  operations: number,
  options: { codes: string[]; header?: string; status?: string[]; listed?: string[] },
): Json => ({
  paths: Object.fromEntries(
    Array.from({ length: operations }, (_, index) => [
      `/items-${String(index).padStart(2, '0')}`,
      {
        get: {
          responses: {
            '200': {
              description: 'OK',
              headers: { 'X-Request-ID': { $ref: '#/components/headers/RequestId' } },
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Item' } } },
            },
            '404': { $ref: '#/components/responses/Failure' },
            '409': {
              ...(index === 0 ? { 'x-error-codes': options.listed ?? ['ERR_A'] } : {}),
              description: 'Conflict',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
            },
          },
        },
      },
    ]),
  ),
  components: {
    headers: { RequestId: { description: options.header ?? 'Id', schema: { type: 'string' } } },
    responses: {
      Failure: {
        description: 'Failure',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
    },
    schemas: {
      Item: {
        type: 'object',
        properties: { status: { type: 'string', enum: options.status ?? ['OPEN'] } },
      },
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: { code: { type: 'string', enum: options.codes } },
          },
        },
      },
    },
  },
});

const report = (before: Json, after: Json): string[] =>
  formatReport(compare(flatten(before), flatten(after))).split('\n');

describe('formatReport', () => {
  it('writes a change of a shared component once, with its count, and the route it is about below', () => {
    const lines = report(
      contract(SHARED_OPERATIONS, { codes: ['ERR_A'] }),
      contract(SHARED_OPERATIONS, { codes: ['ERR_A', 'ERR_B'], listed: ['ERR_A', 'ERR_B'] }),
    );

    expect(lines).toEqual([
      '21 change(s): 0 BREAKING, 21 safe, 0 docs',
      '',
      'Shared by many operations',
      '  safe      response * body.error.code: enum + "ERR_B" (20 places in 10 operations)',
      '',
      'GET /items-00',
      '  safe      response 409: x-error-codes + ERR_B',
    ]);
  });

  it('keeps different changes apart, also of one component', () => {
    const lines = report(
      contract(SHARED_OPERATIONS, { codes: ['ERR_A'] }),
      contract(SHARED_OPERATIONS, { codes: ['ERR_B'], header: 'The id' }),
    );

    expect(lines).toContain(
      '  safe      response * body.error.code: enum + "ERR_B" - "ERR_A" (20 places in 10 operations)',
    );
    expect(lines).toContain(
      '  docs      response * header X-Request-ID: description "Id" → "The id" (10 places in 10 operations)',
    );
  });

  it('names every operation below the limit', () => {
    const few = SHARED_OPERATIONS - 1;
    const lines = report(contract(few, { codes: ['ERR_A'] }), contract(few, { codes: ['ERR_B'] }));

    expect(lines).not.toContain('Shared by many operations');
    expect(lines.filter((line) => line.startsWith('GET /items-'))).toHaveLength(few);
  });

  it('names every operation of a BREAKING change, however many', () => {
    const lines = report(
      contract(SHARED_OPERATIONS, { codes: ['ERR_A'] }),
      contract(SHARED_OPERATIONS, { codes: ['ERR_A'], status: ['OPEN', 'CLOSED'] }),
    );

    expect(lines).not.toContain('Shared by many operations');
    expect(
      lines.filter((line) => line === '  BREAKING  response 200 body.status: enum + "CLOSED"'),
    ).toHaveLength(SHARED_OPERATIONS);
  });

  it('names every added operation, and every place of an added field when they are few', () => {
    const lines = report(
      contract(0, { codes: ['ERR_A'] }),
      contract(SHARED_OPERATIONS, { codes: ['ERR_A'] }),
    );

    expect(lines).not.toContain('Shared by many operations');
    expect(lines.filter((line) => line === '  safe      operation added')).toHaveLength(
      SHARED_OPERATIONS,
    );
  });
});
