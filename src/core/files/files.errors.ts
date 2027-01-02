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
  FILE_JOBS_BUSY: {
    type: 'SERVICE_UNAVAILABLE',
    meaning: {
      id: 'Terlalu banyak pekerjaan berat (misalnya impor) sedang berjalan: tunggu `Retry-After` detik, lalu kirim lagi',
      en: 'Too many heavy jobs (an import, for one) are running: wait `Retry-After` seconds, then send again',
    },
  },
  FILE_IMPORT_NOT_WORKBOOK: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'Yang diimpor harus buku kerja Excel (XLSX), apa pun nama dan Content-Type-nya',
      en: 'An import takes an Excel workbook (XLSX) only, whatever the name and Content-Type say',
    },
  },
  FILE_IMPORT_UNREADABLE: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'Buku kerja tidak bisa dibaca: rusak, terkunci kata sandi, atau butuh memori atau waktu melebihi batas server',
      en: 'The workbook cannot be read: it is damaged, protected by a password, or needs more memory or time than the server allows',
    },
  },
  FILE_IMPORT_HEADERS_MISMATCH: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'Baris pertama lembar pertama bukan kepala kolom templat: unduh templatnya dan isi di situ',
      en: 'The first row of the first sheet is not the header of the template: download the template and fill it in',
    },
  },
  FILE_IMPORT_NO_ROWS: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'Buku kerja tidak berisi baris data di bawah kepala kolom',
      en: 'The workbook holds no row of data under its header',
    },
  },
  FILE_IMPORT_TOO_MANY_ROWS: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'Impor berisi lebih banyak baris daripada batas server (`FILES_IMPORT_MAX_ROWS`): bagi menjadi beberapa berkas',
      en: 'The import holds more rows than the server takes at once (`FILES_IMPORT_MAX_ROWS`): split it into several files',
    },
  },
  FILE_IMPORT_INVALID_ROWS: {
    type: 'VALIDATION_ERROR',
    meaning: {
      id: 'Ada baris yang salah, disebut per sel di `details` (paling banyak 100); tidak ada yang disimpan',
      en: 'Some rows are wrong, named by their cell in `details` (at most 100); nothing was stored',
    },
  },
  FILE_PDF_TOO_LARGE: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'PDF butuh memori, waktu, atau ukuran melebihi batas pekerjaan berat server (`FILES_JOB_*`): persempit isinya',
      en: 'The PDF needs more memory, time or size than the server gives a heavy job (`FILES_JOB_*`): make it smaller',
    },
  },
  FILE_CLIENT_GONE: {
    type: 'BAD_REQUEST',
    meaning: {
      id: 'Klien menutup koneksi sebelum jawabannya siap (PDF belum selesai dibuat, impor belum selesai dibaca); tidak ada yang dikirim atau disimpan',
      en: 'The client closed the connection before the answer was ready (a PDF not made yet, an import not read yet); nothing is sent or saved',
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
