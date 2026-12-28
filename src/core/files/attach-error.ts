import { ConflictError, NotFoundError, type ApiError } from '../errors';
import { FILE_ERRORS } from './files.errors';
import { FILE_MESSAGES } from './files.messages';

/**
 * What a client hears when `FilesRepository.attach()` refuses its file (D131): the same in every
 * module that attaches one. A file of somebody else is a 404 like a missing one. A route that uses
 * it lists 404 and the 409 `FILE_ALREADY_ATTACHED` in its `errors`.
 */
export const attachError = (id: string, refused: 'not_found' | 'already_attached'): ApiError =>
  refused === 'not_found'
    ? new NotFoundError({
        id: `Berkas dengan ID '${id}' tidak ditemukan`,
        en: `File with ID '${id}' not found`,
      })
    : new ConflictError(FILE_MESSAGES.ALREADY_ATTACHED, {
        code: FILE_ERRORS.FILE_ALREADY_ATTACHED,
      });
