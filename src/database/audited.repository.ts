import { eq, getTableColumns, getTableName } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { getActor, getRequestContext } from '../core/context/request-context';
import { InternalServerError } from '../core/errors';
import { diffRecords, snapshotRecord } from '../utils/record-diff.util';
import { recordChanges, type RecordChangeAction, type RecordChangeSet } from './schema';
import { defaultTxHost, TransactionHost, transactionStorage } from './transaction-host';
import { isUniqueViolation, uniqueIndexNames } from './unique-violation';

/** A table with a single-column `id` key (`uuidPrimaryKey()`). */
export type AuditedTable = PgTable & { id: PgColumn };

/** The header a detail row belongs to, recorded with the detail's changes. */
export interface AuditParent {
  table: AuditedTable;
  id: string;
}

export interface AuditOptions<TRow> {
  /** Properties whose values never reach the audit trail (`[REDACTED]`), e.g. `passwordHash`. */
  redact?: readonly (keyof TRow & string)[];
}

/**
 * Bookkeeping columns left out of UPDATE diffs: the audit row itself records when (`changed_at`)
 * and by whom (`actor`).
 */
const NOT_DIFFED = ['updatedAt', 'updatedBy'];

/** Tries of `retryUnique()`: with a value made of enough possibilities the second one succeeds. */
const UNIQUE_ATTEMPTS = 5;

/**
 * Base for repositories whose changes are audited in `record_changes` (D16). Provides the
 * primitives — `inTransaction`, `lockById`, `diff` / `snapshot`, `writeChange` — that
 * `BaseRepository` composes into update / soft delete / restore / delete.
 *
 * Every primitive runs through `this.txHost.tx`. `lockById` and `writeChange` refuse to run
 * outside a transaction: the audit row must commit or roll back together with the change.
 */
export abstract class AuditedRepository<TTable extends AuditedTable> {
  private readonly columnNames: Record<string, string>;
  private readonly decimalColumns: [key: string, column: PgColumn][];

  protected constructor(
    protected readonly table: TTable,
    protected readonly txHost: TransactionHost = defaultTxHost,
    private readonly audit: AuditOptions<TTable['$inferSelect']> = {},
  ) {
    this.columnNames = Object.fromEntries(
      Object.entries(getTableColumns(table)).map(([key, column]) => [key, column.name]),
    );
    this.decimalColumns = Object.entries<PgColumn>(getTableColumns(table)).filter(([, column]) =>
      column.getSQLType().startsWith('numeric('),
    );
  }

  /** The table's SQL name (`record_changes.table_name`, error messages). */
  protected get tableName(): string {
    return getTableName(this.table);
  }

  /** Runs `fn` in a transaction on this repository's connection, or joins the active one. */
  protected async inTransaction<T>(fn: () => Promise<T>): Promise<T> {
    return this.txHost.run(fn);
  }

  /**
   * For a value the application makes up itself, e.g. a reference number (D124): runs `write` again
   * while the unique index `index` refuses its row, up to `attempts` times. `write` makes the value,
   * so that every try has a new one:
   *
   *   this.retryUnique('invoices_owner_number_unique', () =>
   *     this.create({ ...input, number: newInvoiceNumber() }));
   *
   * Any other error is the caller's at once, also a value the client chose that is taken in another
   * index. A refused try leaves nothing behind and does not end a surrounding transaction.
   */
  protected async retryUnique<T>(
    index: string,
    write: () => Promise<T>,
    { attempts = UNIQUE_ATTEMPTS }: { attempts?: number } = {},
  ): Promise<T> {
    // A misspelled name would never match, and be noticed on the first collision in production.
    if (!uniqueIndexNames(this.table).includes(index)) {
      throw new InternalServerError(`${this.tableName} has no unique index "${index}"`);
    }
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await this.txHost.runNested(write);
      } catch (error) {
        if (!isUniqueViolation(error, index)) throw error;
      }
    }
    // Not the violation itself: a service would answer 409 for a value the client never sent.
    throw new InternalServerError(
      `${this.tableName}: "${index}" refused ${String(attempts)} generated values in a row: generate the value inside the callback, from more possibilities`,
    );
  }

  /** `SELECT … FOR UPDATE` by id: the row as it is now, locked until the transaction ends. */
  protected async lockById(id: string): Promise<TTable['$inferSelect'] | null> {
    this.requireTransaction('lockById');
    return (await this.lockWhere(eq(this.table.id, id))).at(0) ?? null;
  }

  /**
   * `SELECT … FOR UPDATE` of every row matching `where`, ordered by id (a stable lock order, so
   * concurrent transactions locking the same rows cannot deadlock each other).
   */
  protected async lockWhere(where: SQL | undefined): Promise<TTable['$inferSelect'][]> {
    this.requireTransaction('lockWhere');
    // Widened: Drizzle's select typing cannot resolve a generic table parameter.
    const table: PgTable = this.table;
    return this.txHost.tx.select().from(table).where(where).orderBy(this.table.id).for('update');
  }

  /** Changed columns from `before` to `patch`, keyed by column name; `{}` when nothing changed. */
  protected diff(
    before: TTable['$inferSelect'],
    patch: Partial<TTable['$inferSelect']>,
  ): RecordChangeSet {
    return this.toColumnNames(
      diffRecords(before, this.withStoredDecimals(patch), {
        redact: this.audit.redact,
        ignore: NOT_DIFFED,
      }),
    );
  }

  /** The whole row keyed by column name, for a hard delete. */
  protected snapshot(record: TTable['$inferSelect']): RecordChangeSet {
    return this.toColumnNames(snapshotRecord(record, { redact: this.audit.redact }));
  }

  /**
   * Appends one audit row (actor and request id from the request context; `parent` for a detail
   * row, so its header's history includes it). An empty change set
   * writes nothing and returns `false`, so an update that changes nothing leaves no trace.
   */
  protected async writeChange(
    action: RecordChangeAction,
    recordId: string,
    changes: RecordChangeSet,
    parent?: AuditParent,
  ): Promise<boolean> {
    this.requireTransaction('writeChange');
    if (Object.keys(changes).length === 0) return false;
    await this.txHost.tx.insert(recordChanges).values({
      tableName: this.tableName,
      recordId,
      action,
      changes,
      actor: getActor(),
      requestId: getRequestContext()?.requestId ?? null,
      parentTable: parent ? getTableName(parent.table) : null,
      parentId: parent?.id ?? null,
    });
    return true;
  }

  /** Decimals as the column stores them: `12.5` over a stored `12.50` is no change (D113). */
  private withStoredDecimals(
    patch: Partial<TTable['$inferSelect']>,
  ): Partial<TTable['$inferSelect']> {
    const values: Record<string, unknown> = { ...patch };
    for (const [key, column] of this.decimalColumns) {
      if (typeof values[key] === 'string') values[key] = column.mapToDriverValue(values[key]);
    }
    return values;
  }

  private toColumnNames(values: Record<string, unknown>): RecordChangeSet {
    return Object.fromEntries(
      Object.entries(values).map(([key, value]) => [this.columnNames[key] ?? key, value]),
    );
  }

  private requireTransaction(operation: string): void {
    if (!transactionStorage.getStore()) {
      throw new InternalServerError(
        `${this.tableName}: ${operation}() must run inside a transaction (use inTransaction())`,
      );
    }
  }
}
