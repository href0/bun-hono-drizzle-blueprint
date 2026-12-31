import { uploadConfig } from '../../config/files';
import { ForbiddenError } from '../../core/errors';
import {
  FILE_ERRORS,
  FILE_MESSAGES,
  fileStorage,
  newStorageKey,
  readFileLink,
  storageUnavailable,
  withReceivedFile,
  type FileStorage,
} from '../../core/files';
import type { Download } from '../../core/response';
import { filesRepository, type FilesRepository } from '../../database/files/files.repository';
import type { StoredFile } from '../../database/schema';

export class FilesService {
  constructor(
    private readonly repository: FilesRepository = filesRepository,
    private readonly storage: FileStorage = fileStorage,
    private readonly maxImagePixels: number = uploadConfig.maxImagePixels,
  ) {}

  /**
   * Stores an upload of the signed-in user (D140): its row, the content, and then the mark that the
   * content is there. Each step is committed before the next one, so whatever breaks off, also a
   * server that is killed or a storage that finishes after its time limit, leaves a row that nobody
   * sees and that leads `files:purge` to the content.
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
      const { id } = await this.repository.create({
        storageKey,
        originalName,
        contentType,
        sizeBytes,
        sha256,
      });
      await this.storage.save(storageKey, path, contentType);
      const stored = await this.repository.markStored(id);
      if (stored === null) {
        // files:purge took the row meanwhile: nothing would lead to this content any more.
        await this.storage.delete(storageKey);
        throw storageUnavailable();
      }
      return stored;
    });
  }

  /**
   * The file a link of this application opens (D132). Every link that is not one gets the same
   * answer: which part of it was wrong is nobody's business.
   */
  async openLink(token: string): Promise<Download> {
    const target = readFileLink(token);
    if (target === undefined) {
      throw new ForbiddenError(FILE_MESSAGES.LINK_INVALID, { code: FILE_ERRORS.FILE_LINK_INVALID });
    }
    const { fileName: originalName, disposition, ...file } = target;
    return this.storage.download({ ...file, originalName }, disposition);
  }
}

export const filesService = new FilesService();
