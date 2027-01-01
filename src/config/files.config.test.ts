import { describe, expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { buildFilesConfig, buildJobConfig, buildUploadConfig } from './files.config';

const production = { NODE_ENV: 'production' } as const;
const development = { NODE_ENV: 'development' } as const;

const S3 = {
  FILES_STORAGE: 's3',
  FILES_S3_BUCKET: 'documents',
  FILES_S3_ACCESS_KEY_ID: 'an-id',
  FILES_S3_SECRET_ACCESS_KEY: 'a-secret-value',
};

/** The message of an invalid configuration. */
const problemOf = (source: Record<string, string>, app: { NODE_ENV: 'production' | 'test' }) => {
  try {
    buildFilesConfig(source, app);
  } catch (error) {
    return (error as Error).message;
  }
  return undefined;
};

describe('files configuration (D128, D129)', () => {
  it('asks for nothing: a project that takes the feature with an update still starts', () => {
    expect(buildFilesConfig({}, production)).toEqual({ storage: 'none' });
    expect(buildFilesConfig({}, development)).toEqual({
      storage: 'disk',
      path: resolve('storage'),
    });
    // The lines of .env.example as they are.
    const template = { FILES_STORAGE: '', FILES_DISK_PATH: ' ', FILES_S3_BUCKET: '' };
    expect(buildFilesConfig(template, production)).toEqual({ storage: 'none' });
    expect(buildFilesConfig(template, development).storage).toBe('disk');
  });

  it('disk: production needs a folder that outlives the container, named in full', () => {
    const disk = { FILES_STORAGE: 'disk' };
    for (const path of [undefined, '', 'storage', './storage']) {
      expect(() => buildFilesConfig({ ...disk, FILES_DISK_PATH: path }, production)).toThrow(
        'FILES_DISK_PATH: must be an absolute path with FILES_STORAGE=disk in production',
      );
    }
    expect(buildFilesConfig({ ...disk, FILES_DISK_PATH: '/data/files' }, production)).toEqual({
      storage: 'disk',
      path: '/data/files',
    });
    expect(buildFilesConfig({ ...disk, FILES_DISK_PATH: 'tmp/files' }, development)).toEqual({
      storage: 'disk',
      path: resolve('tmp/files'),
    });
  });

  it('s3: the endpoint is always named, Amazon S3 of the region when none is set', () => {
    expect(buildFilesConfig(S3, production)).toEqual({
      storage: 's3',
      endpoint: 'https://s3.us-east-1.amazonaws.com',
      region: 'us-east-1',
      bucket: 'documents',
      accessKeyId: 'an-id',
      secretAccessKey: 'a-secret-value',
      timeoutMs: 30_000,
    });
    expect(
      buildFilesConfig({ ...S3, FILES_S3_REGION: 'ap-southeast-3' }, production),
    ).toMatchObject({
      endpoint: 'https://s3.ap-southeast-3.amazonaws.com',
      region: 'ap-southeast-3',
    });
    expect(
      buildFilesConfig(
        { ...S3, FILES_S3_ENDPOINT: 'http://localhost:7070', FILES_S3_TIMEOUT_MS: '500' },
        production,
      ),
    ).toMatchObject({ endpoint: 'http://localhost:7070', timeoutMs: 500 });
  });

  it('s3: names everything that is missing or wrong at once, never a value', () => {
    const missing = problemOf({ FILES_STORAGE: 's3', FILES_S3_ACCESS_KEY_ID: '' }, production);
    for (const name of [
      'FILES_S3_BUCKET',
      'FILES_S3_ACCESS_KEY_ID',
      'FILES_S3_SECRET_ACCESS_KEY',
    ]) {
      expect(missing).toContain(`${name}: is required with FILES_STORAGE=s3`);
    }
    const wrong = problemOf({ ...S3, FILES_S3_ENDPOINT: 'storage.example.com' }, production);
    expect(wrong).toContain('FILES_S3_ENDPOINT: must be an http(s) URL');
    expect(wrong).not.toContain('a-secret-value');
    expect(problemOf({ ...S3, FILES_S3_ENDPOINT: 'ftp://storage' }, production)).toContain(
      'FILES_S3_ENDPOINT',
    );
    expect(problemOf({ ...S3, FILES_S3_TIMEOUT_MS: '0' }, production)).toContain(
      'FILES_S3_TIMEOUT_MS',
    );
  });

  it('s3: refuses a session token in the environment, which Bun would send with every request', () => {
    for (const name of ['AWS_SESSION_TOKEN', 'S3_SESSION_TOKEN']) {
      expect(problemOf({ ...S3, [name]: 'token-value' }, production)).toContain(
        `${name}: must not be set with FILES_STORAGE=s3`,
      );
      expect(problemOf({ ...S3, [name]: 'token-value' }, production)).not.toContain('token-value');
      // Without this storage it is nobody's business here.
      expect(problemOf({ [name]: 'token-value' }, production)).toBeUndefined();
    }
  });

  it('refuses another kind of storage', () => {
    expect(problemOf({ FILES_STORAGE: 'ftp' }, production)).toContain(
      'FILES_STORAGE: must be one of: disk | s3',
    );
  });
});

describe('upload configuration (D133, D134)', () => {
  it('has a limit without being asked: 10 MB, 25 megapixels, links of 5 minutes, 100,000 rows', () => {
    expect(buildUploadConfig({})).toEqual({
      maxBytes: 10_485_760,
      maxImagePixels: 25_000_000,
      linkSeconds: 300,
      exportMaxRows: 100_000,
    });
  });

  it('an export holds at most what one Excel sheet holds under its header', () => {
    expect(buildUploadConfig({ FILES_EXPORT_MAX_ROWS: '1048575' }).exportMaxRows).toBe(1_048_575);
    expect(() => buildUploadConfig({ FILES_EXPORT_MAX_ROWS: '1048576' })).toThrow(
      'FILES_EXPORT_MAX_ROWS',
    );
  });

  it('takes no body the server would refuse before the application sees it', () => {
    const over = { FILES_MAX_BYTES: String(128 * 1024 * 1024 + 1) };
    expect(() => buildUploadConfig(over)).toThrow('FILES_MAX_BYTES');
  });

  it('a link works for a week at most: S3 refuses a longer one', () => {
    expect(buildUploadConfig({ FILES_LINK_TTL_SECONDS: '604800' }).linkSeconds).toBe(604_800);
    expect(() => buildUploadConfig({ FILES_LINK_TTL_SECONDS: '604801' })).toThrow(
      'FILES_LINK_TTL_SECONDS',
    );
  });
});

describe('job configuration (D136)', () => {
  it('has limits without being asked: 2 at once, 20 waiting, 30 s, 256 MB, 10,000 rows', () => {
    expect(buildJobConfig({})).toEqual({
      concurrency: 2,
      queueLength: 20,
      timeoutMs: 30_000,
      maxMemoryBytes: 256 * 1024 * 1024,
      importMaxRows: 10_000,
    });
    // The lines of .env.example as they are.
    expect(
      buildJobConfig({
        FILES_JOB_CONCURRENCY: '2',
        FILES_JOB_QUEUE_LENGTH: '20',
        FILES_JOB_TIMEOUT_SECONDS: '30',
        FILES_JOB_MAX_MEMORY_MB: '256',
        FILES_IMPORT_MAX_ROWS: '10000',
      }),
    ).toEqual(buildJobConfig({}));
  });

  it('takes no line at all, but no job at once or a memory Bun itself does not fit in', () => {
    expect(buildJobConfig({ FILES_JOB_QUEUE_LENGTH: '0' }).queueLength).toBe(0);
    for (const [name, value] of [
      ['FILES_JOB_CONCURRENCY', '0'],
      ['FILES_JOB_TIMEOUT_SECONDS', '0'],
      ['FILES_JOB_MAX_MEMORY_MB', '32'],
      ['FILES_IMPORT_MAX_ROWS', '100001'],
    ] as const) {
      expect(() => buildJobConfig({ [name]: value })).toThrow(name);
    }
  });
});
