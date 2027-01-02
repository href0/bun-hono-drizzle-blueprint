# Panduan Berkas untuk Frontend

Panduan ini untuk developer frontend yang mengunggah, menampilkan, dan mengunduh berkas lewat API ini. Rincian setiap endpoint ada di kontrak API yang di-generate: [api/README.md](api/README.md) (unggah: [api/files.md](api/files.md)). Cara login dan mengirim token: [auth-guide.md](auth-guide.md).

Alurnya tiga langkah:

1. **Unggah** berkas ke `POST /api/v1/files`. Jawabannya berisi `id`.
2. **Tautkan** `id` itu ke data yang memakainya, mis. `POST /api/v1/projects/:id/attachments` dengan `{ "file_id": "…" }`. Unggahan yang tidak ditautkan dihapus setelah sekitar 24 jam.
3. **Tampilkan atau unduh** lewat data tersebut. Yang boleh membaca datanya boleh membaca berkasnya. Tidak ada alamat umum untuk semua berkas.

Contoh di bawah memakai modul contoh `project-attachments`. Modul lain punya alamatnya sendiri dengan bentuk yang sama.

---

## 1. Mengunggah

Kirim berkasnya langsung sebagai body, **bukan** `FormData`:

```typescript
const API = 'https://api.example.com';

async function uploadFile(file: File, accessToken: string): Promise<string> {
  const res = await fetch(`${API}/api/v1/files?file_name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: file,
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.message); // pesan siap tampil; kodenya di body.error.code
  return body.data.id;
}
```

- Yang diterima: JPEG, PNG, WebP, PDF, dan XLSX tanpa makro. Jenisnya dibaca dari **isi**; nama dan `Content-Type` tidak menentukan apa pun. WebP animasi ditolak.
- Batas bawaan: 10 MB per berkas, dan 25 megapiksel (lebar × tinggi) per gambar.
- Gambar ditulis ulang di server. Lokasi dan data kamera hilang, jadi `size_bytes` di jawaban bisa berbeda dari ukuran aslinya.
- Satu berkas per permintaan. **Unggah paling banyak tiga sekaligus** dan antrekan sisanya: gambar diproses bergantian untuk semua pengguna, dan server yang antreannya penuh menjawab 503.

## 2. Menampilkan dan mengunduh

`<img src>` dan tautan biasa tidak bisa mengirim access token. Minta tautan sementara lebih dulu:

```typescript
async function fileUrl(attachmentId: string, disposition: 'inline' | 'attachment', accessToken: string) {
  const res = await fetch(
    `${API}/api/v1/project-attachments/${attachmentId}/link?disposition=${disposition}`,
    { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } },
  );
  const { data } = await res.json(); // { url, expires_at }
  return new URL(data.url, API).href;
}

img.src = await fileUrl(id, 'inline', token); // menampilkan
location.assign(await fileUrl(id, 'attachment', token)); // mengunduh
```

- **Selalu gabungkan dengan `new URL(data.url, API)`.** Tergantung pengaturan server, `url` berupa path (`/api/v1/files/content?token=…`) atau alamat lengkap ke penyimpanan S3. Baris itu benar untuk keduanya. Bila API berada di belakang proxy yang menambah awalan path, sertakan awalan itu sendiri.
- Tautan berlaku sekitar 5 menit (`expires_at`). Mintalah saat akan dipakai, dan jangan disimpan. Yang dibuka sebelum waktunya habis tetap selesai diunduh.
- **Siapa pun yang memegang tautan bisa membuka berkasnya** sampai waktunya habis. Jangan menaruhnya di log, analitik, atau pesan.
- `inline` hanya untuk gambar dan PDF. Berkas lain selalu diunduh.
- PDF dibuka di tab baru, bukan di `<iframe>`: server melarang halamannya ditampilkan di dalam situs lain.
- Nama berkas saat disimpan mengikuti nama aslinya, dengan akhiran yang sesuai isinya.

Bila memakai `fetch` sendiri, tautan tidak diperlukan: `GET /api/v1/project-attachments/:id/content` dengan access token menjawab isi berkasnya.

## 3. Ekspor Excel dan CSV

Ekspor memakai filter yang sama dengan daftarnya, tanpa `page` dan `sort`, dan menjawab berkas, bukan JSON. Karena butuh access token, unduh dengan `fetch`, lalu simpan:

```typescript
async function exportTasks(projectId: string, accessToken: string, format: 'xlsx' | 'csv' = 'xlsx') {
  const query = new URLSearchParams({ format, timezone: 'Asia/Jakarta', q: 'rapat' });
  const res = await fetch(`${API}/api/v1/projects/${projectId}/tasks/export?${query}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw await res.json(); // 400 ERR_FILE_EXPORT_TOO_MANY_ROWS, 404, ...
  const blob = await res.blob(); // gagal bila koneksi putus di tengah: berkasnya tidak utuh
  const link = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(blob),
    download: `project-tasks.${format}`,
  });
  link.click();
  URL.revokeObjectURL(link.href);
}
```

- `timezone` menentukan jam di berkas, karena Excel tidak punya zona waktu. Tanpa itu, jamnya UTC.
- Baris di atas batas server (`FILES_EXPORT_MAX_ROWS`, bawaan 100.000) dijawab 400 sebelum apa pun dikirim. Minta pengguna mempersempit filternya.
- Bila `res.blob()` gagal, server memutus koneksinya di tengah. Jangan simpan apa pun dan tawarkan ekspor lagi.

## 4. Impor Excel

Impor mengisi banyak data sekaligus dari buku kerja Excel. Alurnya: unduh templat, isi satu data per baris di bawah kepala kolomnya, lalu kirim berkasnya sebagai body, seperti unggahan:

```typescript
async function downloadTemplate(projectId: string, accessToken: string) {
  const res = await fetch(`${API}/api/v1/projects/${projectId}/tasks/import/template`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const blob = await res.blob(); // project-tasks-import.xlsx, simpan seperti ekspor
}

async function importTasks(projectId: string, file: File, accessToken: string) {
  const res = await fetch(`${API}/api/v1/projects/${projectId}/tasks/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: file,
  });
  const body = await res.json();
  if (res.status === 400 && body.error.code === 'ERR_FILE_IMPORT_INVALID_ROWS') {
    return body.error.details; // [{ field: 'A3', message: 'Name: …' }, …]: tampilkan per sel
  }
  if (!res.ok) throw new Error(body.message);
  return body.data.count; // jumlah data yang disimpan
}
```

- **Semua atau tidak sama sekali.** Satu baris yang salah membuat tidak ada yang disimpan. Jawabannya menyebut selnya (`A3` = kolom A, baris 3 di Excel), paling banyak 100. Pengguna memperbaiki sel itu dan mengirim berkas yang sama lagi.
- Yang dibaca hanya lembar pertama, dan baris pertamanya harus kepala kolom templat. Kolom tambahan atau kepala yang diganti dijawab `ERR_FILE_IMPORT_HEADERS_MISMATCH`. Baris yang kosong seluruhnya dilewati.
- Batas bawaan: 10 MB per berkas dan 10.000 baris (`FILES_IMPORT_MAX_ROWS`). Buku kerja yang butuh memori atau waktu melebihi batas server dijawab `ERR_FILE_IMPORT_UNREADABLE`, juga yang rusak atau dilindungi kata sandi.
- Angka di kolom teks disimpan sebagai teksnya (`0012` yang diubah Excel menjadi `12` tetap `12`). Format sel sebagai *Text* di Excel bila angka nol di depan penting.
- Impor dikerjakan bergantian untuk semua pengguna. Server yang antreannya penuh menjawab 503 dengan `Retry-After`: tunggu, lalu kirim lagi.

## 5. PDF

Contoh `orders` menjawab satu pesanan beserta itemnya sebagai PDF: `GET /api/v1/orders/:id/pdf?timezone=Asia/Jakarta`. Seperti ekspor, route ini butuh access token, jadi unduh dengan `fetch`:

```typescript
async function openOrderPdf(orderId: string, accessToken: string) {
  const res = await fetch(`${API}/api/v1/orders/${orderId}/pdf?timezone=Asia/Jakarta`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw await res.json(); // 404, 400 ERR_FILE_PDF_TOO_LARGE, 503 ERR_FILE_JOBS_BUSY
  const url = URL.createObjectURL(await res.blob());
  window.open(url); // atau <a download>, seperti ekspor
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
```

- PDF dibuat utuh di server sebelum jawabannya dikirim, biasanya di bawah satu detik. Tampilkan tanda tunggu selama itu.
- `timezone` menentukan jam di dokumen, karena PDF tidak punya zona waktu. Tanpa itu, jamnya UTC.
- Server yang sedang sibuk dengan pekerjaan berat menjawab 503 `ERR_FILE_JOBS_BUSY` dengan header `Retry-After`: tunggu sekian detik, lalu minta lagi.

## 6. Kode error

| Kode | Status | Yang dilakukan |
|---|---|---|
| `ERR_FILE_TYPE_UNSUPPORTED` | 400 | Minta berkas lain; sebutkan jenis yang diterima |
| `ERR_FILE_IMAGE_TOO_LARGE` | 400 | Minta gambar yang lebih kecil lebar dan tingginya |
| `ERR_FILE_UPLOAD_INCOMPLETE` | 400 | Koneksi terputus: unggah lagi |
| `ERR_PAYLOAD_TOO_LARGE` | 413 | Berkas melebihi batas ukuran |
| `ERR_FILE_ALREADY_ATTACHED` | 409 | Berkas sudah dipakai data lain: unggah lagi untuk memakainya di sini |
| `ERR_NOT_FOUND` | 404 | Data atau berkas tidak ada, atau bukan milik pengguna ini |
| `ERR_FILE_EXPORT_TOO_MANY_ROWS` | 400 | Ekspor terlalu banyak baris: persempit filternya |
| `ERR_FILE_IMPORT_NOT_WORKBOOK` | 400 | Yang dikirim bukan buku kerja `.xlsx`: minta berkas dari templat |
| `ERR_FILE_IMPORT_HEADERS_MISMATCH` | 400 | Baris pertama bukan kepala kolom templat: unduh templat lagi |
| `ERR_FILE_IMPORT_NO_ROWS` | 400 | Templat belum diisi |
| `ERR_FILE_IMPORT_TOO_MANY_ROWS` | 400 | Terlalu banyak baris: bagi menjadi beberapa berkas |
| `ERR_FILE_IMPORT_INVALID_ROWS` | 400 | Tampilkan `details` per sel; tidak ada yang disimpan |
| `ERR_FILE_IMPORT_UNREADABLE` | 400 | Buku kerja rusak, dilindungi kata sandi, atau terlalu berat: simpan ulang sebagai `.xlsx` atau bagi isinya |
| `ERR_FILE_LINK_INVALID` | 403 | Tautan kedaluwarsa atau berubah: minta tautan baru |
| `ERR_FILE_IMAGES_BUSY` | 503 | Tunggu selama header `Retry-After` (detik), lalu unggah lagi |
| `ERR_FILE_PDF_TOO_LARGE` | 400 | Dokumen terlalu besar untuk dibuat server: persempit isinya |
| `ERR_FILE_CLIENT_GONE` | 400 | Tidak pernah sampai: dijawab pada koneksi yang sudah ditutup klien sendiri (saat PDF dibuat atau impor dibaca) |
| `ERR_FILE_JOBS_BUSY` | 503 | Tunggu selama header `Retry-After` (detik), lalu kirim impor atau minta PDF lagi |
| `ERR_FILE_STORAGE_UNAVAILABLE` | 503 | Gangguan di server: coba lagi nanti |

Tautan S3 yang kedaluwarsa dijawab oleh S3 sendiri (403, XML), bukan dengan kode di atas. Di keduanya tindakannya sama: minta tautan baru.
