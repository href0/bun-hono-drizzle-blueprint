import { eq, isNotNull, type SQL } from 'drizzle-orm';
import { BaseRepository } from '../base.repository';
import { scopeUserId } from '../row-scope';
import { files, type StoredFile } from '../schema';
import { nowInstant } from '../../utils/datetime.util';
import { defaultTxHost, type TransactionHost } from '../transaction-host';

/** What became of `attach()`: the file, or why it cannot be used. */
export type AttachResult = { file: StoredFile } | { refused: 'not_found' | 'already_attached' };

/**
 * Files of the signed-in user who uploaded them (D107, D131): what somebody else uploaded is a 404.
 * Here and not in a module, because every module that attaches files needs it. Reading a file that
 * is attached to a record goes through that record's own scope, not through this repository.
 *
 * A file is stored in three steps (D140): `create()` its row, save the content under its
 * `storage_key`, then `markStored()`. Until the last one no read finds the row and no record can
 * take it; an upload that breaks off anywhere is left for `files:purge`, row and content.
 */
export class FilesRepository extends BaseRepository<typeof files, 'ownerId'> {
  constructor(txHost: TransactionHost = defaultTxHost) {
    super(files, txHost);
  }

  protected override rowScope(): SQL {
    return eq(files.ownerId, scopeUserId());
  }

  protected override scopeValues(): { ownerId: string } {
    return { ownerId: scopeUserId() };
  }

  /** An upload that is not finished does not exist for anybody (D140). */
  protected override scoped(...conditions: (SQL | undefined)[]): SQL | undefined {
    return super.scoped(isNotNull(files.storedAt), ...conditions);
  }

  /**
   * The content of the row is in the storage: from now on the file exists. `null` when the row is
   * gone: saving took so long that `files:purge` came first.
   */
  async markStored(id: string): Promise<StoredFile | null> {
    return this.updateById(id, { storedAt: nowInstant() });
  }

  /**
   * Marks an upload of the signed-in user as used by a record (`attached_at`), once and for good.
   * The row is locked first: of two records that take the same file at the same moment, one gets
   * it. Call it in the transaction that creates the record, or a failure leaves a file that
   * nobody uses and nobody can use.
   */
  async attach(id: string): Promise<AttachResult> {
    return this.inTransaction(async () => {
      const file = await this.lockById(id);
      // The lock also finds an upload that is not finished: `markStored()` needs it.
      if (file?.deletedAt !== null || file.storedAt === null) return { refused: 'not_found' };
      if (file.attachedAt !== null) return { refused: 'already_attached' };
      const attached = await this.updateById(id, { attachedAt: nowInstant() });
      return attached === null ? { refused: 'not_found' } : { file: attached };
    });
  }
}

export const filesRepository = new FilesRepository();
