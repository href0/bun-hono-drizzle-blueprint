import type { LocalizedMessage } from '../i18n/translate';

export const FILE_MESSAGES = {
  STORAGE_UNAVAILABLE: {
    id: 'Penyimpanan berkas sedang tidak tersedia',
    en: 'File storage is not available at the moment',
  },
} as const satisfies Record<string, LocalizedMessage>;
