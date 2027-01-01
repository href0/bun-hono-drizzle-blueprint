import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { appConfig, type AppConfig } from './app.config';
import { configLoader } from './load-config';
import { parseEnv, type EnvSource } from './parse-env';

/** Outside production, relative to the project folder (ignored by git and the Docker build). */
const LOCAL_FOLDER = 'storage';

/** An empty line in an env file means "not set". */
const optionalText = z
  .string()
  .optional()
  .transform((value) => (value?.trim() ? value.trim() : undefined));

/** `is required` alone would not say that only this storage asks for it. */
const requiredForS3 = z
  .string('is required with FILES_STORAGE=s3')
  .trim()
  .min(1, 'is required with FILES_STORAGE=s3');

const isHttpUrl = (value: string): boolean =>
  URL.canParse(value) && /^https?:$/.test(new URL(value).protocol);

/**
 * `Bun.S3Client` adds a session token of the environment to every request by itself, and no option
 * turns that off: storage servers then refuse keys that need none.
 */
const noSessionToken = optionalText.refine((value) => value === undefined, {
  error:
    'must not be set with FILES_STORAGE=s3: Bun sends it with every storage request, which the server refuses for the keys of FILES_S3_*',
});

const diskSchema = z.object({
  /** The folder that holds the contents; the production image needs a volume there. */
  FILES_DISK_PATH: optionalText,
});

const s3Schema = z.object({
  /** Empty = Amazon S3 of the region. Another service: its S3 endpoint, without the bucket. */
  FILES_S3_ENDPOINT: optionalText.refine((value) => value === undefined || isHttpUrl(value), {
    error: 'must be an http(s) URL like https://storage.example.com',
  }),
  FILES_S3_REGION: optionalText.transform((value) => value ?? 'us-east-1'),
  FILES_S3_BUCKET: requiredForS3,
  FILES_S3_ACCESS_KEY_ID: requiredForS3,
  FILES_S3_SECRET_ACCESS_KEY: requiredForS3,
  /** One request to the storage, the upload of a whole file included; while reading, each piece. */
  FILES_S3_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  AWS_SESSION_TOKEN: noSessionToken,
  S3_SESSION_TOKEN: noSessionToken,
});

const kindSchema = z.object({
  /** Empty = the local folder, and nothing in production (files are then switched off). */
  FILES_STORAGE: optionalText.pipe(z.enum(['disk', 's3']).optional()),
});

/** As much as `Bun.serve` accepts by default: more never reaches the application. */
const MAX_BODY_BYTES = 128 * 1024 * 1024;

const uploadSchema = z.object({
  /** One uploaded file; every other request keeps `HTTP_BODY_LIMIT_BYTES` (D134). */
  FILES_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .max(MAX_BODY_BYTES)
    .default(10 * 1024 * 1024),
  /** Width × height. An image takes about 10 bytes per pixel while it is written anew, two at a time. */
  FILES_MAX_IMAGE_PIXELS: z.coerce.number().int().positive().default(25_000_000),
  /** How long a link to a file works (D132); at most a week, the limit of S3. */
  FILES_LINK_TTL_SECONDS: z.coerce.number().int().positive().max(604_800).default(300),
  /** Rows of one export; more is a 400 before anything is sent. Excel holds 1,048,575 under a header. */
  FILES_EXPORT_MAX_ROWS: z.coerce.number().int().positive().max(1_048_575).default(100_000),
});

export interface UploadConfig {
  maxBytes: number;
  maxImagePixels: number;
  linkSeconds: number;
  exportMaxRows: number;
}

/** Rows of one import are held in memory and stored in one transaction (D122). */
const MAX_IMPORT_ROWS = 100_000;

const jobSchema = z.object({
  /** Heavy jobs in processes of their own at the same time (D136); each may take the memory below. */
  FILES_JOB_CONCURRENCY: z.coerce.number().int().positive().max(64).default(2),
  /** Waiting behind them; the next one is a 503 with `Retry-After`. */
  FILES_JOB_QUEUE_LENGTH: z.coerce.number().int().nonnegative().max(1000).default(20),
  /** A job still running after this is killed. */
  FILES_JOB_TIMEOUT_SECONDS: z.coerce.number().int().positive().max(3600).default(30),
  /** Resident memory of one job; above it the job is killed (Linux only, read every 25 ms). */
  FILES_JOB_MAX_MEMORY_MB: z.coerce.number().int().min(64).max(16_384).default(256),
  /** Data rows of one import; more is a 400, and nothing is stored. */
  FILES_IMPORT_MAX_ROWS: z.coerce.number().int().positive().max(MAX_IMPORT_ROWS).default(10_000),
});

/** The runner of heavy jobs (D136) and the import that uses it. */
export interface JobConfig {
  concurrency: number;
  queueLength: number;
  timeoutMs: number;
  maxMemoryBytes: number;
  importMaxRows: number;
}

export const buildJobConfig = (source: EnvSource): JobConfig => {
  const parsed = parseEnv('files', jobSchema, source);
  return {
    concurrency: parsed.FILES_JOB_CONCURRENCY,
    queueLength: parsed.FILES_JOB_QUEUE_LENGTH,
    timeoutMs: parsed.FILES_JOB_TIMEOUT_SECONDS * 1000,
    maxMemoryBytes: parsed.FILES_JOB_MAX_MEMORY_MB * 1024 * 1024,
    importMaxRows: parsed.FILES_IMPORT_MAX_ROWS,
  };
};

export const buildUploadConfig = (source: EnvSource): UploadConfig => {
  const parsed = parseEnv('files', uploadSchema, source);
  return {
    maxBytes: parsed.FILES_MAX_BYTES,
    maxImagePixels: parsed.FILES_MAX_IMAGE_PIXELS,
    linkSeconds: parsed.FILES_LINK_TTL_SECONDS,
    exportMaxRows: parsed.FILES_EXPORT_MAX_ROWS,
  };
};

/** Where the contents of files are kept. `none` = not configured: the file routes answer 503. */
export type FilesConfig =
  | { storage: 'none' }
  | { storage: 'disk'; path: string }
  | {
      storage: 's3';
      endpoint: string;
      region: string;
      bucket: string;
      accessKeyId: string;
      secretAccessKey: string;
      timeoutMs: number;
    };

/**
 * No variable is required, in no environment: a project that takes this feature with an update
 * starts as before (D127, D128). What a chosen storage needs is checked at startup.
 */
export const buildFilesConfig = (
  source: EnvSource,
  app: Pick<AppConfig, 'NODE_ENV'>,
): FilesConfig => {
  const production = app.NODE_ENV === 'production';
  const { FILES_STORAGE } = parseEnv('files', kindSchema, source);
  const storage = FILES_STORAGE ?? (production ? 'none' : 'disk');
  if (storage === 'none') return { storage };

  if (storage === 'disk') {
    // A relative folder of a container is gone with the container.
    const schema = production
      ? diskSchema.refine(({ FILES_DISK_PATH: path }) => path !== undefined && isAbsolute(path), {
          path: ['FILES_DISK_PATH'],
          error: 'must be an absolute path with FILES_STORAGE=disk in production',
        })
      : diskSchema;
    const { FILES_DISK_PATH } = parseEnv('files', schema, source);
    return { storage, path: resolve(FILES_DISK_PATH ?? LOCAL_FOLDER) };
  }

  const s3 = parseEnv('files', s3Schema, source);
  return {
    storage,
    // Always given: without one Bun takes S3_ENDPOINT or AWS_ENDPOINT of the environment.
    endpoint: s3.FILES_S3_ENDPOINT ?? `https://s3.${s3.FILES_S3_REGION}.amazonaws.com`,
    region: s3.FILES_S3_REGION,
    bucket: s3.FILES_S3_BUCKET,
    accessKeyId: s3.FILES_S3_ACCESS_KEY_ID,
    secretAccessKey: s3.FILES_S3_SECRET_ACCESS_KEY,
    timeoutMs: s3.FILES_S3_TIMEOUT_MS,
  };
};

export const uploadConfig = configLoader.load(buildUploadConfig);

export const jobConfig = configLoader.load(buildJobConfig);

export const filesConfig = configLoader.load((source) => buildFilesConfig(source, appConfig));
