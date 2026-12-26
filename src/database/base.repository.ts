import { and, count, desc, eq, isNotNull, isNull, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { getActor } from '../core/context/request-context';
import type { CursorQuery } from '../core/dto/cursor-query.dto';
import type { ListQuery } from '../core/dto/list-query.dto';
import { InternalServerError } from '../core/errors';
import { AuditedRepository, type AuditedTable, type AuditOptions } from './audited.repository';
import { insertAll } from './bulk-insert';
import { cursorPage, type CursorColumns, type CursorPage } from './cursor-list';
import { listPage, type ListColumns } from './list-query';
import { asOneCondition } from './row-scope';
import { NOW } from './schema/columns';
import { defaultTxHost, type TransactionHost } from './transaction-host';

/**
 * A standalone ("mandiri") or header table: `uuidPrimaryKey()` + `timestamps()` +
 * `auditColumns()` + `softDelete()` (see docs/standards/database.md).
 */
export type BaseTable = AuditedTable & {
  createdAt: PgColumn;
  updatedAt: PgColumn;
  createdBy: PgColumn;
  updatedBy: PgColumn;
  deletedAt: PgColumn;
};

/** Columns the repository fills itself; values passed for them by callers are ignored. */
export const MANAGED_COLUMNS = [
  'id',
  'createdAt',
  'createdBy',
  'updatedAt',
  'updatedBy',
  'deletedAt',
] as const;
type ManagedColumn = (typeof MANAGED_COLUMNS)[number];

/** Insert values without the managed columns (`id` may still be given, e.g. by imports). */
export type CreateInput<TTable extends PgTable> = Omit<
  TTable['$inferInsert'],
  Exclude<ManagedColumn, 'id'>
>;

/** Changeable columns only. */
export type UpdatePatch<TTable extends PgTable> = Partial<
  Omit<TTable['$inferSelect'], ManagedColumn>
>;

/** Property names of a table that `scopeValues()` may fill. */
type InsertKey<TTable extends PgTable> = keyof TTable['$inferInsert'] & string;

export interface PageQuery {
  page: number;
  perPage: number;
  /** Default `created_at DESC, id DESC` — always ends with a unique column, so pages are stable. */
  orderBy?: SQL[];
  /** Extra conditions on top of the repository's own scope (live rows, live parent). */
  where?: SQL;
}

/** Drops managed columns and `undefined` members ("not set") from caller input. */
export const withoutManagedColumns = (input: object): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(input).filter(
      ([key, value]) =>
        value !== undefined && !(MANAGED_COLUMNS as readonly string[]).includes(key),
    ),
  );

/**
 * Repository base for standalone and header tables.
 *
 * - Soft-deleted rows are invisible: every read goes through `scoped()` (`deleted_at IS NULL`).
 * - `created_by` / `updated_by` come from the request actor; callers cannot set them.
 * - Updates, soft deletes and restores lock the row, write only what changed with
 *   `updated_at = now()` (database clock) and append the change to `record_changes` in the same
 *   transaction. There is no hard delete.
 * - Rows can be limited to a scope, typically their owner (D107): `rowScope()` joins every read
 *   and every lock, `scopeValues()` fills the scope's columns. A row outside the scope is treated
 *   as missing (`null` → 404), so another owner's data is never confirmed to exist.
 *
 * `TScoped` names the columns `scopeValues()` fills (`'ownerId'`): callers cannot pass them.
 */
export abstract class BaseRepository<
  TTable extends BaseTable,
  TScoped extends InsertKey<TTable> = never,
> extends AuditedRepository<TTable> {
  protected constructor(
    table: TTable,
    txHost: TransactionHost = defaultTxHost,
    audit: AuditOptions<TTable['$inferSelect']> = {},
  ) {
    super(table, txHost, audit);
  }

  /**
   * The rows this repository may see and change, e.g. `eq(projects.ownerId, scopeUserId())`.
   * Default: no limit. A scope on a column of the table needs `scopeValues()` too: without it,
   * `create` and `createMany` store whatever owner the caller passes.
   */
  protected rowScope(): SQL | undefined {
    return undefined;
  }

  /**
   * Values of the scope's columns, e.g. `{ ownerId: scopeUserId() }`: written by `create` and
   * `createMany`, and dropped from caller input, so a row is never created for, or handed to,
   * somebody else. Naming the column in `TScoped` without overriding this leaves it empty there.
   */
  protected scopeValues(): Pick<TTable['$inferInsert'], TScoped> {
    return {} as Pick<TTable['$inferInsert'], TScoped>;
  }

  /** `deleted_at IS NULL`, the row scope and the given conditions. */
  protected scoped(...conditions: (SQL | undefined)[]): SQL | undefined {
    return and(isNull(this.table.deletedAt), asOneCondition(this.rowScope()), ...conditions);
  }

  /**
   * Every lock stays inside the row scope: update, soft delete and restore lock first, and write
   * only a row they could lock.
   */
  protected override async lockWhere(where: SQL | undefined): Promise<TTable['$inferSelect'][]> {
    return super.lockWhere(and(where, asOneCondition(this.rowScope())));
  }

  async findById(id: string): Promise<TTable['$inferSelect'] | null> {
    // Widened: Drizzle's select typing cannot resolve a generic table parameter.
    const table: PgTable = this.table;
    const rows = await this.txHost.tx
      .select()
      .from(table)
      .where(this.scoped(eq(this.table.id, id)))
      .limit(1);
    return rows.at(0) ?? null;
  }

  async findPage({ page, perPage, orderBy, where }: PageQuery): Promise<TTable['$inferSelect'][]> {
    const table: PgTable = this.table;
    return this.txHost.tx
      .select()
      .from(table)
      .where(this.scoped(where))
      .orderBy(...(orderBy ?? [desc(this.table.createdAt), desc(this.table.id)]))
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

  /**
   * A list query (D41): its page and its total under the same conditions — `q` over
   * `columns.search`, `where` (the module's typed filters), live rows and the row scope.
   */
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
   * A cursor list (D120): the page after `query.cursor`, under the conditions of `findList`, and
   * the cursor of the next one. No total. Default order: `created_at DESC, id DESC`.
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
      newestBy: this.table.createdAt,
      where,
      page: (request) => this.findPage({ page: 1, ...request }),
    });
  }

  /**
   * Inserts a row stamped with the current actor and the scope's values. Not audited: the row
   * itself is the record.
   */
  async create(input: Omit<CreateInput<TTable>, TScoped>): Promise<TTable['$inferSelect']> {
    const table: PgTable = this.table;
    const rows = await this.txHost.join(() =>
      this.txHost.tx.insert(table).values(this.insertValues(input)).returning(),
    );
    const created = rows.at(0);
    if (!created) {
      throw new InternalServerError(`INSERT INTO ${this.tableName} returned no rows`);
    }
    return created;
  }

  /**
   * `create` for many rows: all of them, or none when one fails (D122). Returns them in the order
   * given. The caller bounds the list (`.max()` in the DTO, R95): every row is held in memory.
   */
  async createMany(
    inputs: readonly Omit<CreateInput<TTable>, TScoped>[],
  ): Promise<TTable['$inferSelect'][]> {
    const values = inputs.map((input) => this.insertValues(input));
    return this.txHost.runNested(() => insertAll(this.txHost, this.table, values));
  }

  /**
   * Applies `patch` to a live row: lock → diff → update → audit. Returns the row unchanged (no
   * write, no audit) when nothing changes, `null` when the row does not exist, is soft-deleted or
   * is outside the row scope.
   */
  async updateById(
    id: string,
    patch: Omit<UpdatePatch<TTable>, TScoped>,
  ): Promise<TTable['$inferSelect'] | null> {
    return this.inTransaction(async () => {
      const before = await this.lockById(id);
      if (!before || this.isDeleted(before)) return null;

      const values = this.withoutScopeColumns(withoutManagedColumns(patch));
      const changes = this.diff(before, values);
      if (Object.keys(changes).length === 0) return before;

      const updated = await this.writeRow(id, values);
      await this.writeChange('UPDATE', id, changes);
      return updated;
    });
  }

  /** Hides a live row (`deleted_at = now()`); `null` when it is missing, deleted or out of scope. */
  async softDeleteById(id: string): Promise<TTable['$inferSelect'] | null> {
    return this.inTransaction(async () => {
      const before = await this.lockById(id);
      if (!before || this.isDeleted(before)) return null;

      const deleted = await this.writeRow(id, { deletedAt: NOW });
      await this.writeChange(
        'SOFT_DELETE',
        id,
        this.diff(before, { deletedAt: deleted.deletedAt }),
      );
      return deleted;
    });
  }

  /** Brings a soft-deleted row back; `null` when it is missing, not deleted or out of scope. */
  async restoreById(id: string): Promise<TTable['$inferSelect'] | null> {
    return this.inTransaction(async () => {
      const before = (
        await this.lockWhere(and(eq(this.table.id, id), isNotNull(this.table.deletedAt)))
      ).at(0);
      if (!before) return null;

      const restored = await this.writeRow(id, { deletedAt: null });
      await this.writeChange('RESTORE', id, this.diff(before, { deletedAt: null }));
      return restored;
    });
  }

  /** What an insert stores for `input`: the actor and the scope's values are never the caller's. */
  private insertValues(input: object): Record<string, unknown> {
    const actor = getActor();
    const id = (input as { id?: unknown }).id;
    return {
      ...withoutManagedColumns(input),
      ...(typeof id === 'string' ? { id } : {}),
      ...this.scopeValues(),
      createdBy: actor,
      updatedBy: actor,
    };
  }

  private isDeleted(row: TTable['$inferSelect']): boolean {
    return (row as { deletedAt?: unknown }).deletedAt != null;
  }

  /** A row never leaves its scope through an update. */
  private withoutScopeColumns(values: Record<string, unknown>): Record<string, unknown> {
    const filled = Object.keys(this.scopeValues());
    return Object.fromEntries(Object.entries(values).filter(([key]) => !filled.includes(key)));
  }

  /** UPDATE by id with `updated_at = now()` and `updated_by = actor`, returning the new row. */
  private async writeRow(
    id: string,
    values: Record<string, unknown>,
  ): Promise<TTable['$inferSelect']> {
    const table: PgTable = this.table;
    const rows = await this.txHost.tx
      .update(table)
      .set({ ...values, updatedAt: NOW, updatedBy: getActor() })
      .where(eq(this.table.id, id))
      .returning();
    const updated = rows.at(0);
    if (!updated) {
      throw new InternalServerError(`UPDATE ${this.tableName} returned no rows for a locked row`);
    }
    return updated;
  }
}
