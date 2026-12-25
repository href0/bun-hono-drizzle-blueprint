import { z } from 'zod';
import { paginationQuerySchema } from './common.dto';
import { sortQueryField, type SortKey, type SortQueryField } from './list-query.dto';

/**
 * The query of a cursor list (D120): `?cursor=&per_page=&sort=-created_at` plus the module's typed
 * filters. For a list that keeps growing or is scrolled; every other list takes `page`
 * (`list-query.dto.ts`), never both.
 */

/** Room for any sort value of 255 characters and an id; a longer text is not one of our cursors. */
export const MAX_CURSOR_LENGTH = 4096;

/** What a repository needs from a validated cursor query. */
export interface CursorQuery<TField extends string = string> {
  perPage: number;
  cursor?: string;
  /** At most one key: a cursor holds one sort value and the id. */
  sort?: SortKey<TField>[];
  q?: string;
  /** The query of a paged list does not compile here: its page would be ignored. */
  page?: never;
}

/** Opaque here: the repository, which knows the columns, reads it (`src/database/cursor-list.ts`). */
const cursorQueryField = z.string().min(1).max(MAX_CURSOR_LENGTH).optional().meta({
  description:
    '`meta.next_cursor` of the page before, with the same `sort` and filters; left out = the first page',
});

/** The shape every cursor query starts from. */
export type CursorQueryShape<TField extends string> = {
  cursor: typeof cursorQueryField;
  perPage: (typeof paginationQuerySchema)['shape']['perPage'];
  sort: SortQueryField<TField>;
};

/**
 * The base of a cursor query. Extend it with `q` and filters, and finish it with
 * `strictListQuery()` like any list query: `page` is then an unknown parameter (400). Every field
 * of `sortable` needs an index that ends with it and `id` (`docs/standards/database.md` §6).
 */
export const cursorQuerySchema = <TField extends string>(
  sortable: readonly [TField, ...TField[]],
): z.ZodObject<CursorQueryShape<TField>> =>
  z.object({
    cursor: cursorQueryField,
    perPage: paginationQuerySchema.shape.perPage,
    sort: sortQueryField(sortable, { max: 1 }),
  });
