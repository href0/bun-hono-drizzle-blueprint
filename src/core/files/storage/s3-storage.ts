import type { FilesConfig } from '../../../config/files';
import { contentDisposition } from '../../response/download-response';
import type { LinkTarget } from './file-link';
import { FileStorage, type StoredContent } from './file-storage';
import { signS3Link } from './s3-link';
import { newStorageKey } from './storage-key';

type S3Settings = Omit<Extract<FilesConfig, { storage: 's3' }>, 'storage'>;

const isMissing = (error: unknown): boolean => (error as { code?: string }).code === 'NoSuchKey';

/** Amazon S3, or any service that speaks its protocol, through the client built into Bun. */
export class S3Storage extends FileStorage {
  readonly kind = 's3';
  private readonly client: Bun.S3Client;
  private readonly secretAccessKey: string;
  private readonly timeoutMs: number;

  constructor(settings: S3Settings) {
    super();
    const { endpoint, region, bucket, accessKeyId, secretAccessKey } = settings;
    this.secretAccessKey = secretAccessKey;
    this.timeoutMs = settings.timeoutMs;
    // Every one is named: Bun fills what is left out from the environment.
    this.client = new Bun.S3Client({ endpoint, region, bucket, accessKeyId, secretAccessKey });
  }

  protected async write(key: string, sourcePath: string, contentType: string): Promise<void> {
    await this.inTime(this.client.write(key, Bun.file(sourcePath), { type: contentType }));
  }

  /**
   * A bucket that does not exist looks like a missing object here: the answer to HEAD has no body
   * that would tell them apart. `verify()` asks in a way that does.
   */
  protected async read(key: string): Promise<StoredContent | undefined> {
    try {
      const { size } = await this.inTime(this.client.stat(key));
      return { size, stream: () => this.client.file(key).stream() };
    } catch (err: unknown) {
      if (isMissing(err)) return undefined;
      throw err;
    }
  }

  protected async remove(key: string): Promise<void> {
    await this.inTime(this.client.delete(key));
  }

  /** Signed here, without a request: the storage answers whoever follows it. */
  protected sign(target: LinkTarget, { seconds }: { seconds: number }): string {
    const { storageKey, contentType, disposition, fileName } = target;
    return signS3Link(
      this.client.presign(storageKey, { method: 'GET', expiresIn: seconds }),
      {
        'response-content-type': contentType,
        'response-content-disposition': contentDisposition(disposition, fileName),
      },
      this.secretAccessKey,
    );
  }

  /** Lists, writes and deletes: a key may be allowed one of them and not the others. */
  async verify(): Promise<void> {
    await this.inTime(this.client.list({ maxKeys: 1 }));
    const probe = newStorageKey();
    await this.inTime(this.client.write(probe, 'write check'));
    await this.inTime(this.client.delete(probe));
  }

  /**
   * Bun's client has no time limit and cannot be cancelled: a storage that accepts the connection
   * and stays silent would hold the request for good. The request itself goes on in the
   * background, so a content can still arrive after `save()` failed.
   */
  protected override async inTime<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`The storage did not answer within ${String(this.timeoutMs)} ms`));
      }, this.timeoutMs);
    });
    try {
      return await Promise.race([work, limit]);
    } finally {
      clearTimeout(timer);
    }
  }
}
