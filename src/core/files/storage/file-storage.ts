import { ServiceUnavailableError } from '../../errors';
import { logger } from '../../logger';
import { FILE_ERRORS } from '../files.errors';
import { FILE_MESSAGES } from '../files.messages';
import { assertStorageKey } from './storage-key';

/**
 * A stored content, not read yet: `stream()` reads it piece by piece. A storage that fails on the way
 * breaks the stream off with the same 503, its reason in the log.
 */
export interface StoredContent {
  size: number;
  stream: () => ReadableStream<Uint8Array>;
}

export const storageUnavailable = (): ServiceUnavailableError =>
  new ServiceUnavailableError(FILE_MESSAGES.STORAGE_UNAVAILABLE, {
    code: FILE_ERRORS.FILE_STORAGE_UNAVAILABLE,
  });

/**
 * Where the contents of files are kept (D129). A storage implements the protected methods; the
 * public ones around them refuse a key the application did not make, and turn every failure into
 * one 503 with the reason in the log only, so no storage can forget either.
 *
 * What it is and who may read it is not known here: that is the row in `files`
 * (`src/database/files/`).
 */
export abstract class FileStorage {
  abstract readonly kind: 'disk' | 's3' | 'none';

  /**
   * Stores a copy of the local file `sourcePath`; the caller removes the local file. All or
   * nothing: until the whole content is there, `open()` finds nothing.
   */
  save(key: string, sourcePath: string, contentType: string): Promise<void> {
    return this.attempt('save', key, () => this.write(key, sourcePath, contentType));
  }

  /** The content, or `undefined` when nothing is stored under `key`. */
  open(key: string): Promise<StoredContent | undefined> {
    return this.attempt('open', key, async () => {
      const content = await this.read(key);
      return content && { ...content, stream: () => this.guarded(key, content.stream()) };
    });
  }

  /** Removes the content; nothing stored under `key` is no error. */
  delete(key: string): Promise<void> {
    return this.attempt('delete', key, () => this.remove(key));
  }

  /** Throws the reason when files could not be stored now (the check at startup). */
  abstract verify(): Promise<void>;

  protected abstract write(key: string, sourcePath: string, contentType: string): Promise<void>;
  protected abstract read(key: string): Promise<StoredContent | undefined>;
  protected abstract remove(key: string): Promise<void>;

  /** For a storage that can stay silent: rejects when `work` takes too long. The disk has no limit. */
  protected inTime<T>(work: Promise<T>): Promise<T> {
    return work;
  }

  /** `source`, with the limit and the 503 of every other operation on each piece. */
  private guarded(key: string, source: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
    const reader = source.getReader();
    let cancelled = false;
    // Not waited for: a silent storage does not answer this either.
    const release = (): void => {
      reader.cancel().catch(() => undefined);
    };
    return new ReadableStream<Uint8Array>(
      {
        pull: async (controller): Promise<void> => {
          try {
            const { done, value } = await this.inTime(reader.read());
            if (cancelled) return;
            if (done) controller.close();
            else controller.enqueue(value);
          } catch (err: unknown) {
            // A client that went away is no failure of the storage.
            if (cancelled) return;
            release();
            controller.error(this.failed('read', key, err));
          }
        },
        cancel: (): void => {
          cancelled = true;
          release();
        },
      },
      // Nothing is read before somebody asks for it.
      { highWaterMark: 0 },
    );
  }

  private failed(operation: string, key: string, err: unknown): ServiceUnavailableError {
    logger.error({ err, storage: this.kind, operation, key }, 'File storage failed');
    return storageUnavailable();
  }

  private async attempt<T>(operation: string, key: string, work: () => Promise<T>): Promise<T> {
    assertStorageKey(key);
    try {
      return await work();
    } catch (err: unknown) {
      throw this.failed(operation, key, err);
    }
  }
}
