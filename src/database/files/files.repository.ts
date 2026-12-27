import { eq, type SQL } from 'drizzle-orm';
import { BaseRepository } from '../base.repository';
import { scopeUserId } from '../row-scope';
import { files } from '../schema';
import { defaultTxHost, type TransactionHost } from '../transaction-host';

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
}
