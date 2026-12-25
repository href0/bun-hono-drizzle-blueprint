import type { LocalizedMessage } from '../../../core/i18n';

export const PROJECT_COMMENT_MESSAGES = {
  CREATED: { id: 'Komentar proyek berhasil dibuat', en: 'Project comment created successfully' },
  RETRIEVED: {
    id: 'Komentar proyek berhasil diambil',
    en: 'Project comment retrieved successfully',
  },
  LIST_RETRIEVED: {
    id: 'Daftar komentar proyek berhasil diambil',
    en: 'Project comments retrieved successfully',
  },
  UPDATED: {
    id: 'Komentar proyek berhasil diperbarui',
    en: 'Project comment updated successfully',
  },
  DELETED: { id: 'Komentar proyek berhasil dihapus', en: 'Project comment deleted successfully' },
  RESTORED: {
    id: 'Komentar proyek berhasil dipulihkan',
    en: 'Project comment restored successfully',
  },
} as const satisfies Record<string, LocalizedMessage>;

export const projectCommentNotFoundMessage = (id: string): LocalizedMessage => ({
  id: `Komentar proyek dengan ID '${id}' tidak ditemukan`,
  en: `Project comment with ID '${id}' not found`,
});
