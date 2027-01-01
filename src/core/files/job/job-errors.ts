import { ServiceUnavailableError } from '../../errors';
import { FILE_ERRORS } from '../files.errors';
import { FILE_MESSAGES } from '../files.messages';

export const jobsBusy = (retryAfterSeconds: number): ServiceUnavailableError =>
  new ServiceUnavailableError(FILE_MESSAGES.JOBS_BUSY, {
    code: FILE_ERRORS.FILE_JOBS_BUSY,
    retryAfterSeconds,
  });
