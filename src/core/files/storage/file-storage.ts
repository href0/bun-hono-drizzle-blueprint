import type { Temporal } from 'temporal-polyfill';
import { nowInstant } from '../../../utils/datetime.util';
import { ServiceUnavailableError } from '../../errors';
import { uploadConfig } from '../../../config/files';
import { logger } from '../../logger';
import { FILE_ERRORS } from '../files.errors';
import { INLINE_TYPES, type Disposition, type Download } from '../../response/download-response';
import { FILE_MESSAGES } from '../files.messages';
import { savedName } from '../upload/file-type';
import type { LinkTarget } from './file-link';
import { assertStorageKey } from './storage-key';

/**
 * A stored content, not read yet: `stream()` reads it piece by piece. A storage that fails on the way
 * breaks the stream off with the same 503, its reason in the log.
 */
export interface StoredContent {
  size: number;
  stream: () => ReadableStream<Uint8Array>;
}

/** What a file is sent with: a row of `files` has all of it. */
export interface SendableFile {
  storageKey: string;
  originalName: string;
  contentType: string;
}

/** Opens one file for whoever has it, until `expiresAt` (D132). */
export interface FileLink {
  /** Complete, or a path of this application: resolve it against the address of the API. */
  url: string;
  expiresAt: Temporal.Instant;
}

/** As long as `FILES_LINK_TTL_SECONDS` when nothing else is asked for. */
export interface LinkOptions {
  seconds?: number;
  now?: Temporal.Instant;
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

  constructor(private readonly linkSeconds: number = uploadConfig.linkSeconds) {}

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

  /**
   * The content of `file` for a `DownloadResponse`. The caller has checked who may read it. A content
   * that is gone is a 503 with an error in the log: the row says there is one, so the storage is
   * the wrong one, or was damaged.
   */
  async download(file: SendableFile, disposition: Disposition): Promise<Download> {
    const { storageKey, ...sent } = this.targetOf(file, disposition);
    const content = await this.open(storageKey);
    if (content === undefined) {
      throw this.failed('download', storageKey, new Error('No content under this key'));
    }
    return { ...sent, stream: content.stream };
  }

  /**
   * A link to the content of `file`, for `<img src>` and for saving a file, which send no access
   * token. The caller has checked who may read it: afterwards the link alone is enough.
   */
  link(
    file: SendableFile,
    disposition: Disposition,
    { seconds = this.linkSeconds, now = nowInstant() }: LinkOptions = {},
  ): Promise<FileLink> {
    const target = this.targetOf(file, disposition);
    return this.attempt('link', target.storageKey, async () => {
      const expiresAt = now.add({ seconds });
      return { url: await this.sign(target, { seconds, expiresAt }), expiresAt };
    });
  }

  /**
   * Removes the content, and what a save that broke off left of it (S3: the lifecycle rule of the
   * bucket does that, docs/deployment.md §2); nothing stored under `key` is no error.
   */
  delete(key: string): Promise<void> {
    return this.attempt('delete', key, () => this.remove(key));
  }

  /** Throws the reason when files could not be stored now (the check at startup). */
  abstract verify(): Promise<void>;

  /**
   * Throws when this is not the storage the server stores in, before anything is deleted on its
   * word; it creates nothing, unlike `verify()`. Only the disk can tell.
   */
  checkInUse(): Promise<void> {
    return Promise.resolve();
  }

  protected abstract write(key: string, sourcePath: string, contentType: string): Promise<void>;
  protected abstract read(key: string): Promise<StoredContent | undefined>;
  protected abstract remove(key: string): Promise<void>;
  protected abstract sign(
    target: LinkTarget,
    until: { seconds: number; expiresAt: Temporal.Instant },
  ): string | Promise<string>;

  /** For a storage that can stay silent: rejects when `work` takes too long. The disk has no limit. */
  protected inTime<T>(work: Promise<T>): Promise<T> {
    return work;
  }

  /** Only what a browser shows safely may be `inline`; the name ends the way the content is. */
  private targetOf(file: SendableFile, wanted: Disposition): LinkTarget {
    const { storageKey, originalName, contentType } = file;
    // The rule of `DownloadResponse`, decided here too for the link, which is sent without it.
    const disposition = INLINE_TYPES.has(contentType) ? wanted : 'attachment';
    return { storageKey, fileName: savedName(originalName, contentType), contentType, disposition };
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
