import { describe, expect, it } from 'bun:test';
import { cursorQuerySchema, MAX_CURSOR_LENGTH, type CursorQuery } from './cursor-query.dto';
import {
  instantRangeQuery,
  searchQueryField,
  strictListQuery,
  type ListQuery,
} from './list-query.dto';

const schema = strictListQuery(
  cursorQuerySchema(['createdAt', 'code']).extend({
    q: searchQueryField,
    ...instantRangeQuery('created'),
  }),
  { ranges: ['created'] },
);
const issuesOf = (query: object): string[] => {
  const result = schema.safeParse(query);
  return result.success
    ? []
    : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
};

describe('a cursor query (D120)', () => {
  it('needs nothing: the first page of ten rows', () => {
    expect(schema.parse({})).toEqual({ perPage: 10 });
  });

  it('takes a cursor, a page size, one sort key and the declared filters', () => {
    expect(schema.parse({ cursor: 'abc', perPage: '50', sort: '-created_at', q: 'x' })).toEqual({
      cursor: 'abc',
      perPage: 50,
      sort: [{ field: 'createdAt', direction: 'desc' }],
      q: 'x',
    });
  });

  it('refuses page by name: a list takes page or cursor, never both', () => {
    expect(issuesOf({ page: '2' })).toEqual(['page: Unknown query parameter']);
  });

  it('the query of a paged list does not compile as one', () => {
    const paged: ListQuery = { page: 3, perPage: 10 };
    // @ts-expect-error -- its page would be ignored
    const wrong: CursorQuery = paged;
    expect(wrong.perPage).toBe(10);
  });

  it('refuses a second sort key, an unknown one, and what paged lists refuse', () => {
    expect(issuesOf({ sort: '-created_at,code' })).toEqual(['sort: At most 1 sort key']);
    expect(issuesOf({ sort: 'name' })).toEqual([
      'sort: Unknown sort field "name"; allowed: created_at, code',
    ]);
    expect(issuesOf({ perPage: '101' })).toHaveLength(1);
  });

  it('refuses an empty cursor and one longer than any of ours', () => {
    expect(issuesOf({ cursor: '' })).toHaveLength(1);
    expect(issuesOf({ cursor: 'x'.repeat(MAX_CURSOR_LENGTH) })).toEqual([]);
    expect(issuesOf({ cursor: 'x'.repeat(MAX_CURSOR_LENGTH + 1) })).toHaveLength(1);
  });
});
