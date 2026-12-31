import { Hono } from 'hono';
import { FILE_ERRORS, FILE_LINK_PATH, FILE_TYPES } from '../../core/files';
import { requirePermission, validate } from '../../core/middlewares';
import { describeEndpoint } from '../../core/openapi';
import { filesController } from './files.controller';
import type { PublicRoute } from '../../core/security/public-routes';
import { fileContentQuerySchema, fileResponseSchema, uploadFileQuerySchema } from './files.dto';
import { FILES_MESSAGES } from './files.messages';
import { FILE_PERMISSIONS } from './files.permissions';

const router = new Hono();

/** Opened by the signature in the link, for `PUBLIC_ROUTES` in `src/app.ts` (D105, D132). */
export const FILES_PUBLIC_ROUTES: readonly PublicRoute[] = [
  { method: 'GET', path: FILE_LINK_PATH },
];

const ALL_TYPES = [
  FILE_TYPES.jpeg,
  FILE_TYPES.png,
  FILE_TYPES.webp,
  FILE_TYPES.pdf,
  FILE_TYPES.xlsx,
] as const;

router.post(
  '/',
  describeEndpoint({
    tags: ['Files'],
    summary: 'Upload a file',
    description:
      'The body is the file itself, not a form: one file per request. The answer holds the `id` to attach it with; until a record uses it, only its uploader can. Images are stored anew without their metadata (place, camera), so `size_bytes` and `sha256` are of the stored file.',
    fileBody: {
      contentTypes: ALL_TYPES,
      description:
        'The content of the file, at most `FILES_MAX_BYTES` (default 10 MB). Its type is read from the content; `Content-Type` and the ending of the name decide nothing. Of an animated PNG the first frame is kept; an animated WebP is refused.',
    },
    response: {
      status: 201,
      description: 'Stored',
      message: FILES_MESSAGES.UPLOADED,
      data: fileResponseSchema,
    },
    errors: [
      {
        status: 400,
        codes: [
          FILE_ERRORS.FILE_TYPE_UNSUPPORTED,
          FILE_ERRORS.FILE_IMAGE_TOO_LARGE,
          FILE_ERRORS.FILE_UPLOAD_INCOMPLETE,
        ],
      },
      { status: 503, codes: [FILE_ERRORS.FILE_STORAGE_UNAVAILABLE, FILE_ERRORS.FILE_IMAGES_BUSY] },
    ],
  }),
  requirePermission(FILE_PERMISSIONS.create),
  validate({ query: uploadFileQuerySchema }),
  filesController.upload,
);
router.get(
  '/content',
  describeEndpoint({
    tags: ['Files'],
    summary: 'Open a link to a file',
    description:
      'Where the `url` of a link leads when the server keeps its files on its own disk; with S3 it leads to the storage. Never build this address: ask the record that uses the file for a link. The signature in it replaces the access token, for this one file and until the link expires.',
    response: { status: 200, description: 'The file', file: { contentTypes: ALL_TYPES } },
    errors: [
      { status: 403, codes: [FILE_ERRORS.FILE_LINK_INVALID] },
      { status: 503, codes: [FILE_ERRORS.FILE_STORAGE_UNAVAILABLE] },
    ],
  }),
  validate({ query: fileContentQuerySchema }),
  filesController.content,
);

export { router as filesRouter };
