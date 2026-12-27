import { defineErrorCodes } from '../errors';

/** Why a file cannot be stored or read (D101, D128). */
export const FILE_ERRORS = defineErrorCodes({
  FILE_STORAGE_UNAVAILABLE: {
    type: 'SERVICE_UNAVAILABLE',
    meaning: {
      id: 'Penyimpanan berkas belum diatur di server, atau sedang tidak bisa dipakai',
      en: 'File storage is not configured on the server, or cannot be used at the moment',
    },
  },
});
