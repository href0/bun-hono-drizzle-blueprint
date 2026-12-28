import { uploadConfig } from '../../config/files';
import {
  fileStorage,
  newStorageKey,
  storageUnavailable,
  withReceivedFile,
  type FileStorage,
} from '../../core/files';
import { filesRepository, type FilesRepository } from '../../database/files/files.repository';
import type { StoredFile } from '../../database/schema';

export class FilesService {
  constructor(
    private readonly repository: FilesRepository = filesRepository,
    private readonly storage: FileStorage = fileStorage,
    private readonly maxImagePixels: number = uploadConfig.maxImagePixels,
  ) {}

  /**
   * Stores an upload of the signed-in user. The content first, then its row: a row never names a
   * content that is not there. When the row fails, the content goes again.
   */
  async upload(
    originalName: string,
    body: ReadableStream<Uint8Array> | null,
    signal?: AbortSignal,
  ): Promise<StoredFile> {
    // Before the client sends the whole file for nothing.
    if (this.storage.kind === 'none') throw storageUnavailable();

    const options = { maxImagePixels: this.maxImagePixels, signal };
    return withReceivedFile(body, options, async (file) => {
      const storageKey = newStorageKey();
      const { path, contentType, sizeBytes, sha256 } = file;
      await this.storage.save(storageKey, path, contentType);
      try {
        return await this.repository.create({
          storageKey,
          originalName,
          contentType,
          sizeBytes,
          sha256,
        });
      } catch (err: unknown) {
        // The storage logs its own failure; the client hears why the upload failed.
        await this.storage.delete(storageKey).catch(() => undefined);
        throw err;
      }
    });
  }
}

export const filesService = new FilesService();
