import { z } from 'zod';
import { isoInstant } from '../../core/openapi';

/**
 * No control characters, and none that change the direction of the text: with them a name shows
 * another ending than it has.
 */
const SHOWABLE_NAME = /^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u;

/** `?file_name=`: only shown to people, never a path, and never what decides the type. */
export const uploadFileQuerySchema = z.object({
  fileName: z.string().trim().min(1).max(255).regex(SHOWABLE_NAME, 'Contains invalid characters'),
});

export type UploadFileQueryDto = z.infer<typeof uploadFileQuerySchema>;

/** `?token=` of a link this application signed (D132): what it opens is written in it. */
export const fileContentQuerySchema = z.object({
  token: z.string().max(4096),
});

export type FileContentQueryDto = z.infer<typeof fileContentQuerySchema>;

export const fileResponseSchema = z.object({
  id: z.guid(),
  originalName: z.string(),
  /** What the content is, not what the client called it. */
  contentType: z.string(),
  sizeBytes: z.number().int(),
  sha256: z.string(),
  createdAt: isoInstant(),
});

export type FileResponse = z.infer<typeof fileResponseSchema>;
