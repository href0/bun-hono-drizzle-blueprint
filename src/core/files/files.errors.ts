import { defineErrorCodes } from '../errors';

/** Why a file cannot be stored, read or attached (D101, D128). */
export const FILE_ERRORS = defineErrorCodes({
  FILE_STORAGE_UNAVAILABLE: {
    type: 'SERVICE_UNAVAILABLE',
    meaning: {
      id: 'Penyimpanan berkas belum diatur di server, atau sedang tidak bisa dipakai',
      en: 'File storage is not configured on the server, or cannot be used at the moment',
    },
  },
  FILE_TYPE_UNSUPPORTED: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'Isi berkas bukan JPEG, PNG, WebP, PDF, atau XLSX yang bisa dibaca, apa pun nama dan Content-Type-nya',
      en: 'The content is not a readable JPEG, PNG, WebP, PDF or XLSX, whatever its name and Content-Type say',
    },
  },
  FILE_IMAGE_TOO_LARGE: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'Ukuran gambar (lebar × tinggi) melebihi batas server',
      en: 'The image has more pixels (width × height) than the server accepts',
    },
  },
  FILE_UPLOAD_INCOMPLETE: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'Koneksi terputus sebelum seluruh berkas diterima',
      en: 'The connection ended before the whole file arrived',
    },
  },
  FILE_IMAGES_BUSY: {
    type: 'SERVICE_UNAVAILABLE',
    meaning: {
      id: 'Terlalu banyak gambar sedang diproses: tunggu `Retry-After` detik, lalu unggah lagi',
      en: 'Too many images are being processed: wait `Retry-After` seconds, then upload again',
    },
  },
  FILE_LINK_INVALID: {
    type: 'FORBIDDEN',
    meaning: {
      id: 'Tautan berkas sudah kedaluwarsa, diubah, atau bukan buatan server ini: minta tautan baru',
      en: 'The link to the file is over, was changed, or was not made by this server: ask for a new one',
    },
  },
  FILE_EXPORT_TOO_MANY_ROWS: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'Ekspor berisi lebih banyak baris daripada batas server (`FILES_EXPORT_MAX_ROWS`): persempit filternya',
      en: 'The export holds more rows than the server sends at once (`FILES_EXPORT_MAX_ROWS`): narrow the filter',
    },
  },
  FILE_ALREADY_ATTACHED: {
    type: 'CONFLICT',
    meaning: {
      id: 'Berkas sudah dipakai data lain; unggah lagi untuk memakainya di tempat lain',
      en: 'Another record already uses the file; upload it again to use it elsewhere',
    },
  },
});
