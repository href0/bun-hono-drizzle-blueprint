import { eq, type SQL } from 'drizzle-orm';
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

  /**
   * Marks an upload of the signed-in user as used by a record (`attached_at`), once and for good.
   * The row is locked first: of two records that take the same file at the same moment, one gets
   * it. Call it in the transaction that creates the record, or a failure leaves a file that
   * nobody uses and nobody can use.
   */
  async attach(id: string): Promise<AttachResult> {
    return this.inTransaction(async () => {
      const file = await this.lockById(id);
      if (file?.deletedAt !== null) return { refused: 'not_found' };
      if (file.attachedAt !== null) return { refused: 'already_attached' };
      const attached = await this.updateById(id, { attachedAt: nowInstant() });
      return attached === null ? { refused: 'not_found' } : { file: attached };
    });
  }
}

export const filesRepository = new FilesRepository();
