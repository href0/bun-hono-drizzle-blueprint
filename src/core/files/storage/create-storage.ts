import { filesConfig, type FilesConfig } from '../../../config/files';
import { logger, safeErrorMessage } from '../../logger';
import { DiskStorage } from './disk-storage';
import { FileStorage } from './file-storage';
import { S3Storage } from './s3-storage';

/** Production without `FILES_STORAGE`: the application runs, everything about files is a 503. */
class NoStorage extends FileStorage {
  readonly kind = 'none';

  verify(): Promise<never> {
    return Promise.reject(new Error('FILES_STORAGE is not set'));
  }

  protected write(): Promise<never> {
    return this.verify();
  }

  protected read(): Promise<never> {
    return this.verify();
  }

  protected remove(): Promise<never> {
    return this.verify();
  }

  protected sign(): Promise<never> {
    return this.verify();
  }
}

export const createFileStorage = (config: FilesConfig): FileStorage => {
  switch (config.storage) {
    case 'none':
      return new NoStorage();
    case 'disk':
      return new DiskStorage(config.path);
    case 's3':
      return new S3Storage(config);
  }
};

/** The storage of this application. */
export const fileStorage: FileStorage = createFileStorage(filesConfig);

/**
 * Says at startup whether files can be stored, so a folder that cannot be written or a wrong key is
 * found before the first upload. It cannot see that a folder is not on a volume (docs/deployment.md).
 * Never stops the server, like an unreachable Redis: everything else works.
 */
export const reportFileStorage = async (storage: FileStorage = fileStorage): Promise<void> => {
  try {
    await storage.verify();
    logger.info({ storage: storage.kind }, 'File storage is ready');
  } catch (err: unknown) {
    logger.warn(
      { err: safeErrorMessage(err), storage: storage.kind },
      'WARNING: Files cannot be stored; every request that needs the storage answers 503.',
    );
  }
};
