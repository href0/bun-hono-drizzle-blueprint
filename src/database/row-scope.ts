import { sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { getAuthenticatedUser } from '../core/context/request-context';
import { InternalServerError } from '../core/errors';

/** Property names of a table that `scopeValues()` may fill. */
export type InsertKey<TTable extends PgTable> = keyof TTable['$inferInsert'] & string;

/**
 * The signed-in user a row scope is about: use it in `rowScope()`, `scopeValues()` and
 * `parentScope()` of rows that belong to a user (D107, D108).
 *
 * Without a signed-in user (a job, a seed, a webhook) it throws instead of returning
 * nothing: a scope that silently disappeared would open every owner's rows. Such a caller, and an
 * administrator who may see every row, uses a repository of its own without the scope (D109).
 */
export const scopeUserId = (): string => {
  const user = getAuthenticatedUser();
  if (!user) {
    throw new InternalServerError(
      'Rows limited to their owner were asked for without a signed-in user: use a repository without the scope here (D109)',
    );
  }
  return user.id;
};

/**
 * Keeps the condition of a scope hook one unit inside `and(…)`, which puts no parentheses around
 * its members: a raw `owner_id = … or shared` would otherwise undo every condition next to it, the
 * row's id included.
 */
export const asOneCondition = (condition: SQL | undefined): SQL | undefined =>
  condition && sql`(${condition})`;
