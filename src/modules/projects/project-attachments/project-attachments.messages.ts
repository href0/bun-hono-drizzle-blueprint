import type { LocalizedMessage } from '../../../core/i18n';

export const PROJECT_ATTACHMENT_MESSAGES = {
  CREATED: { id: 'Lampiran berhasil dibuat', en: 'Attachment created successfully' },
  RETRIEVED: { id: 'Data lampiran berhasil diambil', en: 'Attachment retrieved successfully' },
  LIST_RETRIEVED: {
    id: 'Daftar lampiran berhasil diambil',
    en: 'Attachments retrieved successfully',
  },
  LINK_CREATED: {
    id: 'Tautan lampiran berhasil dibuat',
    en: 'Link to the attachment created successfully',
  },
  DELETED: { id: 'Lampiran berhasil dihapus', en: 'Attachment deleted successfully' },
  RESTORED: { id: 'Lampiran berhasil dipulihkan', en: 'Attachment restored successfully' },
} as const satisfies Record<string, LocalizedMessage>;

export const projectAttachmentNotFoundMessage = (id: string): LocalizedMessage => ({
  id: `Lampiran dengan ID '${id}' tidak ditemukan`,
  en: `Attachment with ID '${id}' not found`,
});
