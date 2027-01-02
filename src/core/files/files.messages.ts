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
  JOBS_BUSY: {
    id: 'Server sedang mengerjakan banyak pekerjaan berat. Coba lagi beberapa saat lagi',
    en: 'The server is busy with many heavy jobs. Try again in a moment',
  },
  PDF_TOO_LARGE: {
    id: 'Dokumen terlalu besar untuk dibuat server. Persempit isinya',
    en: 'The document is too large for the server to make. Make it smaller',
  },
  CLIENT_GONE: {
    id: 'Koneksi ditutup sebelum berkas selesai dibuat',
    en: 'The connection was closed before the file was made',
  },
  IMPORT_NOT_WORKBOOK: {
    id: 'Yang bisa diimpor hanya buku kerja Excel (.xlsx)',
    en: 'Only an Excel workbook (.xlsx) can be imported',
  },
  IMPORT_UNREADABLE: {
    id: 'Buku kerja tidak bisa dibaca. Simpan ulang sebagai .xlsx tanpa kata sandi, lalu impor lagi',
    en: 'The workbook cannot be read. Save it again as .xlsx without a password, then import it again',
  },
  IMPORT_TOO_HEAVY: {
    id: 'Buku kerja terlalu berat untuk dibaca server. Kurangi isinya atau bagi menjadi beberapa berkas',
    en: 'The workbook is too heavy for the server to read. Reduce its content or split it into several files',
  },
  IMPORT_NO_ROWS: {
    id: 'Buku kerja tidak berisi baris data di bawah kepala kolom',
    en: 'The workbook holds no row of data under its header',
  },
  IMPORT_CELL_WITHOUT_COLUMN: {
    id: 'Kolom ini tidak ada di templat: kosongkan selnya',
    en: 'This column is not in the template: leave the cell empty',
  },
  IMPORT_INVALID_ROWS: {
    id: 'Ada baris yang salah. Perbaiki sel yang disebut, lalu impor lagi; belum ada yang disimpan',
    en: 'Some rows are wrong. Correct the cells named, then import again; nothing was stored',
  },
} as const satisfies Record<string, LocalizedMessage>;

/** The count and the limit: the client can narrow its filter by that much. */
export const exportTooManyRowsMessage = (count: number, limit: number): LocalizedMessage => ({
  id: `Ekspor berisi ${String(count)} baris, batasnya ${String(limit)}. Persempit filternya`,
  en: `The export holds ${String(count)} rows, at most ${String(limit)} can be sent. Narrow the filter`,
});

/** What the first row should say: the headers of the template, in order. */
export const importHeadersMismatchMessage = (headers: readonly string[]): LocalizedMessage => ({
  id: `Baris pertama harus berisi kepala kolom templat: ${headers.join(', ')}. Unduh templatnya dan isi di situ`,
  en: `The first row must hold the headers of the template: ${headers.join(', ')}. Download the template and fill it in`,
});

/** The rows sent and the limit: the client can split the file by that much. */
export const importTooManyRowsMessage = (limit: number): LocalizedMessage => ({
  id: `Impor berisi lebih dari ${String(limit)} baris. Bagi menjadi beberapa berkas`,
  en: `The import holds more than ${String(limit)} rows. Split it into several files`,
});
