import { BadRequestError, ServiceUnavailableError } from '../../errors';
import { FILE_ERRORS } from '../files.errors';
import { FILE_MESSAGES } from '../files.messages';

export const typeUnsupported = (): BadRequestError =>
  new BadRequestError(FILE_MESSAGES.TYPE_UNSUPPORTED, { code: FILE_ERRORS.FILE_TYPE_UNSUPPORTED });

export const imageTooLarge = (): BadRequestError =>
  new BadRequestError(FILE_MESSAGES.IMAGE_TOO_LARGE, { code: FILE_ERRORS.FILE_IMAGE_TOO_LARGE });

/** The client went away, or its connection did: nobody hears this, but it is no 500. */
export const uploadIncomplete = (): BadRequestError =>
  new BadRequestError(FILE_MESSAGES.UPLOAD_INCOMPLETE, {
    code: FILE_ERRORS.FILE_UPLOAD_INCOMPLETE,
  });

export const imagesBusy = (retryAfterSeconds: number): ServiceUnavailableError =>
  new ServiceUnavailableError(FILE_MESSAGES.IMAGES_BUSY, {
    code: FILE_ERRORS.FILE_IMAGES_BUSY,
    retryAfterSeconds,
  });

export const importNotWorkbook = (): BadRequestError =>
  new BadRequestError(FILE_MESSAGES.IMPORT_NOT_WORKBOOK, {
    code: FILE_ERRORS.FILE_IMPORT_NOT_WORKBOOK,
  });
