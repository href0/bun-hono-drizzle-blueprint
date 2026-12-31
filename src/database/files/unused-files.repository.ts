import { and, asc, count, eq, gt, isNull, lt, type SQL } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import { getActor } from '../../core/context/request-context';
import { AuditedRepository } from '../audited.repository';
import { files } from '../schema';
import { NOW } from '../schema/columns';
import { defaultTxHost, type TransactionHost } from '../transaction-host';

/**
 * Uploaded before `before`, and no record ever took it (`attached_at`). That includes an upload that
 * broke off (D140): no record can take one.
 */
const unusedSince = (before: Temporal.Instant): SQL | undefined =>
  and(isNull(files.attachedAt), lt(files.createdAt, before));

/**
 * The uploads of everybody that no record uses (D139), for `bun run files:purge` alone: a request
 * goes through `FilesRepository`, which knows the files of its own user only.
 */
export class UnusedFilesRepository extends AuditedRepository<typeof files> {
  constructor(txHost: TransactionHost = defaultTxHost) {
    super(files, txHost);
  }

  async count(before: Temporal.Instant): Promise<number> {
    const rows = await this.txHost.tx
      .select({ total: count() })
      .from(files)
      .where(unusedSince(before));
    return rows.at(0)?.total ?? 0;
  }

  /** The next `limit` ids after `after`, in the order of the ids. */
  async findIds(before: Temporal.Instant, limit: number, after?: string): Promise<string[]> {
    const rows = await this.txHost.tx
      .select({ id: files.id })
      .from(files)
      .where(and(unusedSince(before), after === undefined ? undefined : gt(files.id, after)))
      .orderBy(asc(files.id))
      .limit(limit);
    return rows.map(({ id }) => id);
  }

  /**
   * Deletes the row and its content; `false` when a record took the file meanwhile. In two
   * transactions, so never call it inside another one:
   *
   * 1. `withdraw()`: from its commit on no record can take the file, whatever happens next.
   * 2. The row, then the content, before the commit. When either fails the row is back and leads the
   *    next run to what is left, but nobody can use it: its content may be gone already.
   */
  async remove(
    id: string,
    before: Temporal.Instant,
    removeContent: (storageKey: string) => Promise<void>,
  ): Promise<boolean> {
    if (!(await this.withdraw(id, before))) return false;
    return this.inTransaction(async () => {
      const withdrawn = and(eq(files.id, id), unusedSince(before), isNull(files.storedAt));
      const file = (await this.lockWhere(withdrawn)).at(0);
      if (file === undefined) return false;
      await this.writeChange('DELETE', id, this.snapshot(file));
      await this.txHost.tx.delete(files).where(eq(files.id, id));
      await removeContent(file.storageKey);
      return true;
    });
  }

  /**
   * Takes back the mark that the content is there (D140), so that the file exists for nobody. The
   * lock is the one `FilesRepository.attach()` takes: one of the two comes first, and the other finds
   * the file used, or gone.
   */
  private async withdraw(id: string, before: Temporal.Instant): Promise<boolean> {
    return this.inTransaction(async () => {
      const file = (await this.lockWhere(and(eq(files.id, id), unusedSince(before)))).at(0);
      if (file === undefined) return false;
      if (file.storedAt === null) return true;
      await this.txHost.tx
        .update(files)
        .set({ storedAt: null, updatedAt: NOW, updatedBy: getActor() })
        .where(eq(files.id, id));
      await this.writeChange('UPDATE', id, this.diff(file, { storedAt: null }));
      return true;
    });
  }
}
