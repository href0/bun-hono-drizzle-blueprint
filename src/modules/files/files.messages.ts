import type { LocalizedMessage } from '../../core/i18n';

export const FILES_MESSAGES = {
  UPLOADED: { id: 'Berkas berhasil diunggah', en: 'File uploaded successfully' },
} as const satisfies Record<string, LocalizedMessage>;
