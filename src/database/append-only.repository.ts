import { and, count, desc, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { CursorQuery } from '../core/dto/cursor-query.dto';
import type { ListQuery } from '../core/dto/list-query.dto';
import { InternalServerError } from '../core/errors';
import { insertAll } from './bulk-insert';
import { cursorPage, type CursorColumns, type CursorPage } from './cursor-list';
import { listPage, type ListColumns } from './list-query';
import { asOneCondition, type InsertKey } from './row-scope';
import { defaultTxHost, type TransactionHost } from './transaction-host';

/** A record table (log / history): `sequentialPrimaryKey()` + `timestamps()`, in `APPEND_ONLY_TABLES`. */
export type AppendOnlyTable = PgTable & { id: PgColumn; createdAt: PgColumn };

/** Insert values without the columns the database fills (`id` identity, timestamps). */
export type AppendInput<TTable extends PgTable> = Omit<
  TTable['$inferInsert'],
  'id' | 'createdAt' | 'updatedAt'
>;

export interface RecordPageQuery {
  page: number;
  perPage: number;
  where?: SQL;
  /** Default `id DESC` — newest first (the identity follows insertion order). */
  orderBy?: SQL[];
}

/**
 * Repository base for record tables: rows are only ever appended and read —
 * there is no update or delete, and nothing to audit (the table is the record). Retention, if
 * any, is an operational job (partitions), not application code.
 *
 * Records can be limited to a scope, typically their owner (D107), with the hooks of
 * `BaseRepository`: `rowScope()` joins every read, `scopeValues()` fills the scope's columns.
 * `TScoped` names those columns (`'ownerId'`): callers cannot pass them.
 */
export abstract class AppendOnlyRepository<
  TTable extends AppendOnlyTable,
  TScoped extends InsertKey<TTable> = never,
> {
  protected constructor(
    protected readonly table: TTable,
    protected readonly txHost: TransactionHost = defaultTxHost,
  ) {}

  /**
   * The records this repository may see, e.g. `eq(activities.ownerId, scopeUserId())`. Default: no
   * limit. A scope on a column of the table needs `scopeValues()` too: without it, `append` and
   * `appendMany` store whatever owner the caller passes.
   */
  protected rowScope(): SQL | undefined {
    return undefined;
  }

  /**
   * Values of the scope's columns, e.g. `{ ownerId: scopeUserId() }`: written by `append` and
   * `appendMany` over anything the caller passes, so a record is never stored for somebody else.
   */
  protected scopeValues(): Pick<TTable['$inferInsert'], TScoped> {
    return {} as Pick<TTable['$inferInsert'], TScoped>;
  }

  /** The row scope and the given conditions: where every read starts, one of a module too. */
  protected scoped(...conditions: (SQL | undefined)[]): SQL | undefined {
    return and(asOneCondition(this.rowScope()), ...conditions);
  }

  async append(input: Omit<AppendInput<TTable>, TScoped>): Promise<TTable['$inferSelect']> {
    // Widened: Drizzle's insert typing cannot resolve a generic table parameter.
    const table: PgTable = this.table;
    const rows = await this.txHost.join(() =>
      this.txHost.tx
        .insert(table)
        .values({ ...input, ...this.scopeValues() })
        .returning(),
    );
    const created = rows.at(0);
    if (!created) {
      throw new InternalServerError('INSERT into an append-only table returned no rows');
    }
    return created;
  }

  /** `append` for many rows: all of them, or none when one fails (D122); in the order given. */
  async appendMany(
    inputs: readonly Omit<AppendInput<TTable>, TScoped>[],
  ): Promise<TTable['$inferSelect'][]> {
    const values = inputs.map((input) => ({ ...input, ...this.scopeValues() }));
    return this.txHost.runNested(() => insertAll(this.txHost, this.table, values));
  }

  async findPage({
    page,
    perPage,
    where,
    orderBy,
  }: RecordPageQuery): Promise<TTable['$inferSelect'][]> {
    const table: PgTable = this.table;
    return this.txHost.tx
      .select()
      .from(table)
      .where(this.scoped(where))
      .orderBy(...(orderBy ?? [desc(this.table.id)]))
      .limit(perPage)
      .offset((page - 1) * perPage);
  }

  async count(where?: SQL): Promise<number> {
    const table: PgTable = this.table;
    const rows = await this.txHost.tx
      .select({ total: count() })
      .from(table)
      .where(this.scoped(where));
    return rows.at(0)?.total ?? 0;
  }

  /** A list query (D41): its page and its total under the same conditions. */
  async findList<TField extends string>(
    query: ListQuery<TField>,
    columns: ListColumns<TField>,
    where?: SQL,
  ): Promise<{ rows: TTable['$inferSelect'][]; total: number }> {
    return listPage({
      query,
      columns,
      id: this.table.id,
      where,
      page: (orderBy, condition) =>
        this.findPage({ page: query.page, perPage: query.perPage, orderBy, where: condition }),
      count: (condition) => this.count(condition),
    });
  }

  /**
   * A cursor list (D120): the page after `query.cursor` and the cursor of the next one. No total.
   * Default order: `id DESC`, which the primary key serves; with a row scope that takes an index on
   * its column and `id`.
   */
  async findCursorList<TField extends string>(
    query: CursorQuery<TField>,
    columns: CursorColumns<TField>,
    where?: SQL,
  ): Promise<CursorPage<TTable['$inferSelect']>> {
    return cursorPage({
      query,
      columns,
      table: this.table,
      where,
      page: (request) => this.findPage({ page: 1, ...request }),
    });
  }
}
