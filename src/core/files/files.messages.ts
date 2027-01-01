import type { LocalizedMessage } from '../i18n/translate';

export const FILE_MESSAGES = {
  STORAGE_UNAVAILABLE: {
    id: 'Penyimpanan berkas sedang tidak tersedia',
    en: 'File storage is not available at the moment',
  },
  TYPE_UNSUPPORTED: {
    id: 'Isi berkas tidak dikenali. Yang diterima: JPEG, PNG, WebP, PDF, dan XLSX',
    en: 'The content of the file is not supported. Accepted: JPEG, PNG, WebP, PDF and XLSX',
  },
  IMAGE_TOO_LARGE: {
    id: 'Ukuran gambar terlalu besar. Perkecil lebar dan tingginya, lalu unggah lagi',
    en: 'The image is too large. Reduce its width and height, then upload it again',
  },
  IMAGES_BUSY: {
    id: 'Server sedang memproses banyak gambar. Coba lagi beberapa saat lagi',
    en: 'The server is processing many images. Try again in a moment',
  },
  UPLOAD_INCOMPLETE: {
    id: 'Berkas tidak diterima seluruhnya. Unggah lagi',
    en: 'The file did not arrive completely. Upload it again',
  },
  LINK_INVALID: {
    id: 'Tautan berkas tidak berlaku atau sudah kedaluwarsa',
    en: 'The link to the file is not valid or has expired',
  },
  ALREADY_ATTACHED: {
    id: 'Berkas sudah dipakai data lain. Unggah lagi untuk memakainya di sini',
    en: 'Another record already uses the file. Upload it again to use it here',
  },
} as const satisfies Record<string, LocalizedMessage>;

/** The count and the limit: the client can narrow its filter by that much. */
export const exportTooManyRowsMessage = (count: number, limit: number): LocalizedMessage => ({
  id: `Ekspor berisi ${String(count)} baris, batasnya ${String(limit)}. Persempit filternya`,
  en: `The export holds ${String(count)} rows, at most ${String(limit)} can be sent. Narrow the filter`,
});
