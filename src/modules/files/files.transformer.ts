import type { StoredFile } from '../../database/schema';
import type { FileResponse } from './files.dto';

/** Without `storage_key`: where a content is kept is nobody's business (D129). */
export const toFileResponse = (entity: StoredFile): FileResponse => ({
  id: entity.id,
  originalName: entity.originalName,
  contentType: entity.contentType,
  sizeBytes: entity.sizeBytes,
  sha256: entity.sha256,
  createdAt: entity.createdAt,
});
