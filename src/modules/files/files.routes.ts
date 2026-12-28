import { Hono } from 'hono';
import { FILE_ERRORS, FILE_TYPES } from '../../core/files';
import { requirePermission, validate } from '../../core/middlewares';
import { describeEndpoint } from '../../core/openapi';
import { filesController } from './files.controller';
import { fileResponseSchema, uploadFileQuerySchema } from './files.dto';
import { FILES_MESSAGES } from './files.messages';
import { FILE_PERMISSIONS } from './files.permissions';

const router = new Hono();

router.post(
  '/',
  describeEndpoint({
    tags: ['Files'],
    summary: 'Upload a file',
    description:
      'The body is the file itself, not a form: one file per request. The answer holds the `id` to attach it with; until a record uses it, only its uploader can. Images are stored anew without their metadata (place, camera), so `size_bytes` and `sha256` are of the stored file.',
    fileBody: {
      contentTypes: [
        FILE_TYPES.jpeg,
        FILE_TYPES.png,
        FILE_TYPES.webp,
        FILE_TYPES.pdf,
        FILE_TYPES.xlsx,
      ],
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

export { router as filesRouter };
