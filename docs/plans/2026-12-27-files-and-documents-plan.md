# Plan — Berkas dan dokumen (Wave 4)

| Atribut | Nilai |
|---|---|
| Status | IN PROGRESS — Langkah 1–6 di `main` (PR #50–#61), Langkah 7 (review penutupan) di PR-nya sendiri; Langkah 1–4 adalah v6.1.0, Langkah 5 v6.2.0 (tag dan GitHub Release menunggu user); berikutnya Langkah 8 |
| Tanggal | 2026-12-27 |
| Tujuan | Proyek bisa menerima, menyimpan, dan membagikan berkas dengan aman, mengekspor dan mengimpor Excel, dan membuat PDF, tanpa server berhenti melayani dan tanpa menulis ulang pola itu sendiri (`decisions.md` §3, Wave 4) |

## Lanjut dari sini

**Posisi repo**: `main` berisi Langkah 1–6 (Langkah 6, PDF, PR #61 di `74bbc7d`, belum dirilis); perbaikan review penutupan (Langkah 7) masuk lewat PR-nya sendiri dari `fix/files-closing-review`. Versi 6.1.0 ada di `7c2d322` (PR #55), versi 6.2.0 di commit rilisnya (PR dari `chore/release-v6.2.0`). Tag `v6.1.0` dan `v6.2.0` belum ada: push tag dari cloud ditolak, jadi user membuatnya dari laptopnya, `v6.1.0` lebih dulu.
**Sudah diputuskan — jangan tanya lagi**: urutan Wave 4 → tenancy → Wave 1 Langkah 3–7 (2026-12-24); irama rilis D127: yang masuk `main` tidak merusak proyek turunan, jadi setiap bagian di bawah terbit sebagai MINOR begitu selesai; cakupan, urutan, dan D128–D132, semuanya (a); server S3 untuk test: Versity S3 Gateway (2026-12-27); D139 dan D140; D135 (a) `hucre` 1.4.0 dikunci, dipilih user 2027-01-01; temuan checkpoint diperbaiki sebelum Langkah 4 (user, 2027-01-01); D136 (a) menurut usulnya, karena teks Langkah 5 yang disetujui sudah memintanya (2027-01-01, dijalankan otomatis atas izin user); D137 (a) dengan alasan yang sama, karena teks Langkah 6 menyebut `pdfmake` (2027-01-02).
**Berikutnya, berurutan**:

1. Tag `v6.1.0` dan `v6.2.0` dan GitHub Release-nya oleh user (`git-workflow.md` §1.1 butir 4–5).
2. Langkah 8: dokumen akhir, rilis v6.3.0 dengan PDF. Bahan dari review penutupan: baris D138 di `decisions.md` §1 baru menyebut `project-attachments` (ekspor dan impor di `project-tasks`, PDF di `orders` belum); butir Wave 4 di §3 masih menulis gelombang ini sebagai rencana; blok *Files, left open…* di §3 bisa ditandai khusus fitur `files`.

**Checkpoint Langkah 1–3** (review terpisah pada `37bb159`, isi `a9157dee`: CHANGES REQUESTED, 0 blocker, 3 should fix, 7 catatan). Diperbaiki di `fix/files-checkpoint`:

1. `files:purge` berhenti selamanya bila tiga berkas tertua selalu gagal (misalnya tabel yang menunjuk `files` tanpa `attach()`): sekarang hanya 503 penyimpanan yang dihitung berturut-turut; kegagalan milik satu berkas dicatat di log dan dilewati.
2. `files:purge` di container tanpa volume `disk` menghapus baris dan meninggalkan isinya selamanya: `verify()` saat start menulis `.files-root`, dan `files:purge` menolak folder tanpanya (`FileStorage.checkInUse()`).
3. Plan ini usang dan catatan terbuka hanya ada di sini: posisi diperbarui, catatan yang tetap terbuka dipindah ke `decisions.md` §3.
4. Catatan untuk Langkah 4: aturan `inline` hanya untuk gambar dan PDF, dan log aliran yang putus, pindah ke `DownloadResponse` (`INLINE_TYPES`, `body()`), jadi berlaku juga untuk ekspor.

Catatan lain yang ikut diperbaiki: keterangan yang hanya benar untuk disk (`files.md` §1, `files.schema.ts`), kalimat tabel tanpa `attach()` di `files.md` §6, dan komentar bahwa `storage_key` tidak pernah sampai ke klien (tautan membawanya). Sisanya ke `decisions.md` §3: `+` di access key S3, batas diam Bun sebelum `FILES_S3_TIMEOUT_MS` (bawaan Bun, bukan `src/index.ts`), unduhan tanpa `Range`/`Content-Length`, `FileLink` tanpa transformer di contoh, panduan yang menyebut route contoh, indeks `attached_at`.

**Temuan review Langkah 2, putaran 1, dan jawabannya**:

1. WebP animasi ditolak, bukan disimpan bingkai pertamanya: teksnya dibetulkan di route, kode, dan `files.md`; PNG dan WebP animasi masing-masing punya test.
2. Profil ICC tetap disalin (tanpa itu warna foto berubah): pengecualiannya ditulis di `files.md` dan D133, dengan test.
3. Berkas sementara hasil tulis ulang dibuat lebih dulu dengan mode 600; Bun mempertahankannya.
4. Bawaan `FILES_MAX_IMAGE_PIXELS` 25 MP; dokumen menyebut sekitar 10 byte per piksel. Diukur ulang: satu gambar 25 MP sampai 252 MB, dua 504 MB, 22 kiriman sekaligus 645 MB.
5. Antrean gambar (`ImageQueue`): dua dikerjakan, 20 menunggu, berikutnya 503 `ERR_FILE_IMAGES_BUSY` dengan `Retry-After`; klien yang pergi keluar dari antrean. `ServiceUnavailableError` mendapat `retryAfterSeconds`.
6. Jumlah yang berjalan bersamaan diuji (`image-queue.test.ts`).
7. Arti `ERR_PAYLOAD_TOO_LARGE` menyebut juga batas milik route.
8. Orientasi EXIF hanya diterapkan pada JPEG: batasnya ditulis di `files.md`, dengan test untuk WebP.

Catatan peninjau juga ditulis: ukuran tersimpan, makro, `deleted_at` di `withFiles()`, `tmpfs`, `CHANGELOG.md`, serta `README.md` dan skill `init-project`.

**Catatan review Langkah 2, dan jawabannya di Langkah 3**: `Retry-After` pada 503 tertulis di dokumen OpenAPI; `files.md` §5 dan §7 menjelaskan klien yang pergi setelah berkasnya lengkap dan antrean yang berlaku per server; test yang memegang antrean melepasnya di `finally`. Proses yang mati antara `storage.save()` dan barisnya meninggalkan isi yang tidak ditemukan `files:purge`: dipecahkan dengan D140.

**Temuan review Langkah 3, putaran 1** (isi `81f057c3`). Tiga yang pertama **sudah diperbaiki**, dengan test (log 2027-01-01); catatan 4–6 dijawab di *Checkpoint Langkah 1–3* di atas:

1. **Blocker**: dengan S3, tautan untuk nama yang panjang selalu 503. `Bun.S3Client.presign()` melempar `ERR_S3_INVALID_SIGNATURE` bila alamatnya melewati sekitar 960 karakter (`s3-storage.ts`, `sign()`). Nama terpanjang yang masih bisa: 28 huruf CJK, 41 `é`, 226 huruf Latin; unggah menerima 255. Tambahkan nama 255 huruf multi-byte ke `describeFileStorage()`.
2. **Should fix**: server yang mati **selama** `save()` meninggalkan isi yang tidak dihapus `files:purge`, padahal barisnya ikut hilang. Disk: `<key>.<uuid>.part`; `remove()` harus menghapusnya juga. S3: berkas di atas sekitar 5 MB dikirim per bagian, dan bagiannya tertinggal; wajibkan aturan lifecycle `AbortIncompleteMultipartUpload` di `deployment.md` §2. Betulkan teks di `files.md` §1, §3, §5, D140, `files.schema.ts`, `deployment.md` §5, `CHANGELOG.md`. `killed-upload.ts` hanya mematikan proses sesudah `save()`.
3. **Should fix**: purge yang gagal setelah isinya terhapus mengembalikan baris yang masih bisa ditautkan (`unused-files.repository.ts`, `remove()`): isinya hilang tanpa kabar. Perbaikan: commit `stored_at = null` lebih dulu, baru hapus baris dan isi.
4. Catatan: tiga berkas pertama yang tidak bisa dihapus menghentikan setiap purge di tempat yang sama, dan `inARow = 0` tidak dijaga test (`purge-files.ts`).
5. Catatan: batas diam Bun (10 detik, `src/index.ts`) mendahului `FILES_S3_TIMEOUT_MS` (30 detik), jadi penyimpanan yang diam tidak pernah dijawab 503; putus di tengah tidak dicatat.
6. Catatan: unduhan yang berhenti lebih dari 10 detik terputus dan tidak bisa dilanjutkan (tanpa `Range`); `download()` membuang ukuran, jadi tanpa `Content-Length`; purge tanpa volume disk menghapus baris dan melapor berhasil.

**Catatan review Langkah 3, putaran 2** (isi `c3d65756`, APPROVED; semuanya boleh dibiarkan, bahan checkpoint):

1. Access key S3 yang mengandung `+`: unggah berhasil, tautannya 403. `Bun.S3Client` menulis kunci itu tanpa encoding, jadi `presign()` bawaannya sama. Perbaikan: berikan `accessKeyId` ke `signS3Link()` (`s3-link.ts`).
2. Tabel yang menunjuk `files` tanpa `attach()`: purge gagal karena foreign key, seperti sebelumnya, tetapi `stored_at`-nya kini sudah kosong, jadi berkas itu tidak terlihat lagi lewat `FilesRepository`. Isinya tidak hilang. Cukup satu kalimat di `files.md` §6.
3. Dua keterangan hanya benar untuk disk: `files.schema.ts` (baris 17 dan 33) dan contoh `delete()` di `files.md` §1. Tambahkan bahwa bagian di S3 dihapus aturan bucket.

**Konteks untuk sesi baru**:

- **Pola fitur opsional**: `src/core/partner/` dan `src/config/partner.ts` (D103, D104); entri di `FEATURES` (`scripts/lib/feature-prune.ts:42`); opsi `setup` diklasifikasikan di `SETUP_OPTION_COVERAGE` (`scripts/lib/acceptance.ts`, R91). Nama `files` adalah kata umum, jadi jejaknya dicari dengan pola `trace` di entrinya: nama baru di kode yang tidak cocok dengan pola itu tidak tertangkap `lint:setup`.
- **Tempat yang berubah di Langkah 2 dan 3**: batas body `src/core/app/build-app.ts:102`; body selain JSON dibaca `{}` di `src/core/middlewares/validate.ts:119`; `asyncHandler` hanya mengirim `ApiResponse` sebagai JSON (`src/core/middlewares/async-handler.ts:9`); route non-JSON hari ini memakai `describeRoute()` langsung (`openapi.md` §7).
- **Pola pemilik data**: `src/modules/projects/projects.repository.ts` (`ownedProjects()`), `src/database/row-scope.ts`, `database.md` §6, dan `test/integration/projects.int.ts` (dua pengguna). Pembersihan berkala: `scripts/purge-refresh-tokens.ts` dengan `src/database/maintenance/purge-refresh-tokens.ts`.
- **Tidak merusak (D127)**: bagian `AppParts` yang wajib, tanda `@deprecated`, dan aturan lint baru yang bisa gagal di kode proyek, semuanya dihitung perubahan yang merusak.
- **Mengukur**: ukur waktu tertahan (jarak terlama antar-giliran `setInterval` 1 ms), bukan hanya waktu total, dan jalankan setiap pustaka di proses sendiri. Untuk PostgreSQL sungguhan: test sementara `test/integration/zz-*.int.ts`, `bun run env dev test:int zz-`, lalu hapus.
- **`Bun.S3Client`** (dicoba 2026-12-27): tidak punya batas waktu dan tidak bisa dibatalkan (server yang diam ditunggu lebih dari 40 detik); `stat` pada bucket yang tidak ada dijawab seperti berkas yang tidak ada (`list` membedakannya); `AWS_SESSION_TOKEN`, `S3_SESSION_TOKEN`, dan `S3_ENDPOINT` di environment dipakai diam-diam, dan token itu tidak bisa dimatikan; tidak ada perintah membuat bucket (akalnya di `test/integration/files.int.ts`).
- **Test S3 lokal**: `docs/standards/files.md` §4. Test ujung ke ujung `scripts/lib/feature-enable.test.ts` meng-clone `HEAD`, jadi merah sampai perubahan `setup` di-commit; buktikan di clone berisi commit snapshot (`GIT_INDEX_FILE` sementara, `write-tree`, `commit-tree`).
- **Berkas jahat untuk test Langkah 5**: XLSX sah dengan satu sel berisi 300 MB huruf yang sama, dikemas `fflate` tingkat 9 (294 KB).

## Cakupan

**Masuk**: penyimpanan di disk atau S3; unggah gambar, PDF, dan Excel yang isinya diperiksa; unduh dan tautan bertanda tangan; ekspor Excel dan CSV; impor Excel dengan templatnya; PDF; pelaksana pekerjaan berat dengan antrean, batas waktu, dan batas memori.

**Tidak masuk, tetap di `decisions.md` §3 sampai ada proyek yang butuh**:

- Unggah langsung dari browser ke S3 (presigned PUT), dan unggah yang bisa dilanjutkan. Bisa ditambahkan di atas D129 tanpa mengubah kontrak.
- Pemindai virus. Yang disiapkan hanya tempatnya: berkas baru bisa dipakai setelah pemeriksaan selesai (Langkah 2).
- Pekerjaan latar (job, penjadwal, "ekspor akan dikirim lewat email"). Hasil ukur di bawah menunjukkan ekspor dan impor cukup cepat untuk dijawab dalam satu permintaan.
- Dokumen Word, tanda tangan digital, dan PDF dari HTML (lihat D137).
- HEIC dari iPhone: `Bun.Image` menolaknya di Linux, saat dibaca maupun ditulis. Dijawab dengan error yang menyebut jenis yang diterima.

## Hasil pengukuran

Dijalankan 2026-12-27 di laptop pengembangan (Linux, 12 inti, Bun 1.5.0), setiap baris di proses sendiri. *Tertahan* = waktu terlama server tidak bisa melayani permintaan lain.

| Yang diukur | Waktu | Tertahan | Tambahan memori |
|---|---|---|---|
| Tulis Excel 50.000 baris × 10 kolom, `exceljs` | 2,5 s | 1.647 ms | 708 MB |
| Sama, `write-excel-file` | 1,6 s | 1.486 ms | 268 MB |
| Sama, `hucre` utuh | 0,6 s | 520 ms | 334 MB |
| Sama, `hucre` streaming, sumber per 1.000 baris | 0,5 s | **18 ms** | 42 MB |
| Tulis Excel 500.000 baris, `hucre` streaming | 4,7 s | **15 ms** | 52 MB |
| Tulis CSV 50.000 baris per 1.000 | 0,1 s | 4 ms | 25 MB |
| Baca Excel 50.000 baris, `hucre` streaming | 0,6 s | 501 ms | 75 MB |
| Baca Excel jahat: 294 KB yang mengembang jadi satu sel 300 MB, dengan `maxRows: 1000` | 1,7 s | 222 ms | **701 MB** |
| PDF tabel 1.000 baris, `pdfmake` | 0,3 s | 263 ms | 52 MB |
| Gambar 12 MP → 800 px WebP, `Bun.Image` | 0,07 s | 1 ms | 13 MB |
| 20 unggahan 10 MB sekaligus, multipart (`formData()`) | 0,4 s | – | 217–227 MB |
| Sama, isi berkas dialirkan ke disk | 0,3 s | – | **38–39 MB** |

Lainnya, juga dijalankan:

- **Proses anak** (`Bun.spawn`): mulai dan selesai 13–15 ms. Dihentikan dengan `SIGKILL` saat memorinya melewati 256 MB (dibaca dari `/proc/<pid>/status` tiap 25 ms; puncaknya 256–290 MB), dan setelah 5 detik bila macet. Berjalan dengan `env: {}`, jadi tidak membawa secret.
- **`Bun.Image`** menolak gambar di atas `maxPixels` sebelum dibuka. Gambar yang ditulis ulang kehilangan EXIF (termasuk lokasi) dan data yang ditempel di belakangnya.
- **`Bun.S3Client`** membuat tautan bertanda tangan tanpa jaringan, dengan `Content-Disposition`. **Belum dicoba**: simpan dan baca ke server S3 sungguhan.
- **Kerentanan**: `exceljs` membawa `unzipper` (high, GHSA-2756-j7rr-9464); `file-type` pernah punya dua (GHSA-5v7r-6r5c-r473, GHSA-j47w-4g3g-c36v), keduanya di pemeriksa format yang tidak kita butuhkan; `hucre` dan `pdfmake` tidak punya yang diketahui.

## Keputusan

Disetujui user 2026-12-27:

| ID | Keputusan | Opsi | Dipilih | Alasan |
|---|---|---|---|---|
| D128 | Bentuk fitur | (a) satu fitur opsional `files` di `src/core/files/` (D104), entri di `FEATURES` (D84), ikut terpasang kecuali `setup --no-files` · (b) dua fitur, `files` dan `documents` · (c) selalu ada | **(a)** | Hampir setiap aplikasi butuh. Setiap fitur menambah penanda, opsi `setup`, dan kombinasi acceptance (R91). Memisah belakangan hanya menambah opsi, jadi tidak merusak; menggabungkan belakangan merusak. (c) memaksa tabel dan dua pustaka ke proyek yang tidak memakainya |
| D129 | Tempat isi berkas | (a) satu antarmuka kecil, dua pelaksana: `disk` dan `s3` (`Bun.S3Client`, tanpa dependency), dipilih lewat konfigurasi · (b) hanya S3 · (c) di PostgreSQL (`bytea`) | **(a)** | Pengembangan lokal tidak butuh layanan tambahan, dan production bisa lebih dari satu server. (b) mewajibkan S3 di laptop. (c) membesarkan database dan cadangannya. `disk` di production sah untuk satu server dengan volume; ditulis di `deployment.md` |
| D130 | Cara berkas dikirim | (a) isi berkas sebagai body, dialirkan ke disk sementara: `POST /files?file_name=…` · (b) `multipart/form-data` · (c) langsung ke S3 | **(a)** | Memori ±38 MB lawan ±220 MB untuk 20 unggahan 10 MB. Nama berkas lewat query memakai `validate()` yang ada; multipart hari ini dibaca `{}` (`validate.ts`, `parseRequestBody`). Di browser cukup `fetch(url, { method: 'POST', body: file })`. Harganya: satu berkas per permintaan, dan form HTML tanpa JavaScript tidak bisa. (c) melewati pemeriksaan isi dan tidak ada di `disk` |
| D131 | Siapa yang boleh membuka berkas | (a) lewat data pemiliknya: modul menautkan `file_id`, dan unduhnya di route modul itu dengan hak aksesnya sendiri · (b) satu route umum `/files/:id` dengan permission | **(a)** | Hak baca berkas mengikuti hak baca datanya, termasuk pemilik baris (D107). Dengan (b) siapa pun yang memegang permission itu bisa membuka semua berkas dengan mengganti id. Berkas yang belum ditautkan hanya milik pengunggahnya, dan dihapus `files:purge` setelah 24 jam |
| D132 | Membuka berkas di browser | (a) route unduh dengan token, ditambah tautan bertanda tangan yang berlaku singkat (bawaan 5 menit) untuk `<img>` dan unduhan · (b) hanya dengan token · (c) alamat publik tetap | **(a)** | `<img src>` tidak bisa mengirim token. Tautan dibuat setelah hak akses diperiksa. `s3` memakai tautannya sendiri, `disk` memakai tanda tangan HMAC aplikasi; pemanggil hanya menerima `url` dan `expires_at`. Tautan yang bocor berlaku sampai habis waktunya |

Diputuskan di awal langkahnya, dengan usul yang sudah ada:

| ID | Keputusan | Opsi | Usul | Alasan | Langkah |
|---|---|---|---|---|---|
| D133 (disetujui 2026-12-27) | Mengenali jenis berkas | (a) pemeriksa sendiri untuk lima jenis (JPEG, PNG, WebP, PDF, XLSX), gambar ditulis ulang `Bun.Image` · (b) pustaka `file-type` | **(a)** | Yang diterima daftar pendek, jadi yang diperiksa juga pendek; kedua kerentanan `file-type` ada di format di luar kebutuhan atau di pembacaan ZIP. Menulis ulang gambar membuang EXIF dan data tempelan | 2 |
| D134 (disetujui 2026-12-27) | Batas ukuran per route | (a) bagian `bodyLimits` di `AppParts`, terlihat di `src/app.ts` seperti `PUBLIC_ROUTES` (D105) · (b) menaikkan `HTTP_BODY_LIMIT_BYTES` | **(a)** | Batas 1 MB berlaku global sebelum route dikenali (`build-app.ts`, langkah 5). (b) membuka 10 MB juga untuk login. Bagian ini **harus opsional**: `AppParts` yang wajib membuat setiap proyek gagal type-check, jadi MAJOR (D127) | 2 |
| D135 (disetujui 2027-01-01) | Pustaka Excel | (a) `hucre` di balik antarmuka sendiri · (b) `write-excel-file` + `read-excel-file` · (c) `exceljs` | **(a)** | Satu-satunya yang streaming di hasil ukur, tanpa dependency, MIT. **Risikonya**: baru sejak Maret 2026 dan satu pemelihara. Karena itu versinya dikunci, dan test membuka hasilnya dengan pustaka lain. (c) kerentanan high | 4 |
| D136 (diputuskan 2027-01-01) | Tempat pekerjaan berat | (a) yang membaca kiriman orang atau menahan server (impor, PDF) di proses anak; ekspor streaming dan gambar tetap di server · (b) semuanya di proses anak · (c) worker | **(a)** | Ekspor hanya menahan 15–18 ms, jadi proses anak menambah rumit tanpa hasil. Batas memori worker tidak berlaku di Bun 1.5.0 | 5 |
| D137 (diputuskan 2027-01-02) | Pustaka PDF | (a) `pdfmake` · (b) `pdfkit` langsung · (c) HTML lewat Chromium | **(a)** | Tabel dengan kepala berulang dan nomor halaman sudah ada, dan akses berkas serta jaringannya bisa ditutup (`setLocalAccessPolicy`, `setUrlAccessPolicy`). (b) menulis tata letak sendiri. (c) menambah browser ke image dan permukaan serangan | 6 |
| D138 (disetujui 2026-12-27) | Modul contoh | (a) `project-attachments` di bawah `projects`; ekspor dan impor di `project-tasks`; PDF dari `orders` · (b) modul baru yang berdiri sendiri | **(a)** | Lampiran di bawah proyek menguji pemilik data dua tingkat (D107). Semuanya dihapus `setup` | 2 |

## Langkah

| # | Langkah | 🔍 | Status | Commit |
|---|---|---|---|---|
| 1 | Fitur `files` dan penyimpanan |  | ✅ | `86b860a` |
| 2 | Unggah |  | ✅ | `7511479` |
| 3 | Unduh, tautan, dan pembersihan → **rilis v6.1.0** | 🔍 | ✅ | `37bb159` |
| 4 | Ekspor Excel dan CSV → ikut **rilis v6.1.0** |  | ✅ | `505da86` |
| 5 | Pelaksana pekerjaan berat dan impor Excel → **rilis v6.2.0** | 🔍 | ✅ | `661960b` |
| 6 | PDF |  | ✅ | `74bbc7d` |
| 7 | Review penutupan (`README.md` → *Review checkpoints*) | 🔍 | ✅ | PR berikutnya setelah #61 |
| 8 | Dokumen akhir, keputusan ke `decisions.md`, **rilis v6.3.0** |  | ⬜ |  |

Legenda: ⬜ belum · 🔄 dikerjakan · 👀 menunggu review · ✅ selesai · ⏸ ditunda

Gate setiap langkah: `validate:full`, `build`, `test:int`, `verify:scaffold`. Langkah 1, 2, 5, dan setiap rilis juga acceptance `--combo a`: menyentuh `setup`, migrasi, atau `Dockerfile` (`quality-gates.md` §1). Semua langkah ditinjau peninjau terpisah (`code-review.md` §2: `src/core/`, kontrak API).

**Syarat yang berlaku di semua langkah (D127)**: proyek v6.0.0 yang mengambil rilis ini tanpa mengubah kode dan tanpa mengisi variabel baru tetap lulus gate dan tetap menyala.

### Langkah 1 — Fitur `files` dan penyimpanan

**Langkah**:

1. `src/core/files/storage/`: antarmuka `FileStorage` (simpan dari berkas sementara, baca, hapus, buat tautan) dengan `disk` dan `s3`. Kunci penyimpanan dibuat aplikasi, tidak pernah dari nama kiriman.
2. Konfigurasi `src/config/files.config.ts` + `.env.example`. Tanpa pengaturan: `disk` di folder lokal saat pengembangan; di production fiturnya tidak aktif dan route-nya menjawab 503, sedangkan server tetap menyala dan mencatat peringatan.
3. Tabel `files` (pemilik, kunci, nama asli, jenis, ukuran, SHA-256, `attached_at`) dengan repository berlingkup pemilik (D107).
4. Entri `files` di `FEATURES`, opsi `--no-files` di `setup` dan wizard, klasifikasinya di `SETUP_OPTION_COVERAGE`, kombinasi acceptance.
5. `feature:enable` menggabungkan juga `dependencies`, dan menyebut `bun install` serta `db:migrate` di langkah berikutnya (dua butir di `decisions.md` §3; fitur ini yang pertama membutuhkannya).
6. `Dockerfile`: `/app` milik root sedangkan server berjalan sebagai `bun`, jadi `disk` butuh volume yang boleh ditulis. Ditulis di `deployment.md`, bersama cadangannya.
7. `git-workflow.md` §1.2: opsi `--no-files` hanya dikenal `setup` rilis baru, jadi cara mengambil pembaruan perlu menyebut opsi per sisi.

**Selesai bila**:

- [x] Satu set test yang sama lulus untuk `disk` dan `s3`; `s3` terhadap server sungguhan di CI (PR #50)
- [x] Kunci seperti `../../etc/passwd` tidak pernah keluar dari folder penyimpanan
- [x] `setup --no-files` tidak menyisakan jejak (`lint:setup`), dan `feature:enable files` mengembalikannya di proyek yang sudah berisi modul
- [x] Proyek v6.0.0 naik ke isi ini, dengan dan tanpa fiturnya, tanpa mengubah kode sendiri
- [x] Gate hijau; dokumen diperbarui di perubahan yang sama

### Langkah 2 — Unggah

**Langkah**: `POST /files` menurut D130, dengan permission `files.create`. Isi dialirkan ke berkas sementara sambil dihitung ukuran dan SHA-256-nya, dikenali jenisnya dari isi (D133), gambar ditulis ulang dengan `maxPixels`, baru disimpan. `bodyLimits` (D134). `describeEndpoint()` mendapat bentuk body biner, menggantikan catatan `openapi.md` §7. Contoh `project-attachments` (D138): menautkan berkas mengisi `attached_at` dalam transaksi yang sama.

**Selesai bila**:

- [x] Jenis ditentukan isi: HTML bernama `foto.jpg`, atau dengan `Content-Type: image/jpeg`, ditolak 400 yang menyebut jenis yang diterima
- [x] Ukuran berlebih = 413, juga tanpa `Content-Length`; route lain tetap 1 MB (chaos: batas dicabut → test gagal)
- [x] Foto dengan lokasi GPS tersimpan tanpa lokasinya
- [x] Koneksi yang putus di tengah unggahan, atau penyimpanan yang gagal, tidak menyisakan berkas sementara maupun baris
- [x] Menautkan berkas milik orang lain, atau yang sudah tertaut, = 404 / 409
- [x] 20 unggahan 10 MB sekaligus menambah memori di bawah 100 MB
- [x] `openapi:check`: tidak ada perubahan BREAKING; gate hijau; dokumen diperbarui

### Langkah 3 — Unduh, tautan, dan pembersihan

**Diputuskan user 2026-12-29**: isi berkas tidak dihapus otomatis setelah datanya di-soft-delete (D139); `url` untuk `disk` berupa path saja (D132).

**Diputuskan user 2026-12-31**: baris berkas dicatat lebih dulu, lalu ditandai `stored_at` setelah isinya tersimpan (D140, migrasi 0017). `files:purge` menghapus yang tidak pernah ditandai.

**Langkah**: jawaban berkas di samping `ApiResponse` untuk `asyncHandler` dan penjaga kontrak; tautan bertanda tangan (D132), yang untuk `disk` dibuka tanpa access token, jadi route-nya didaftarkan di `PUBLIC_ROUTES` (`src/app.ts`, D105) dan hanya dijaga tanda tangannya; `bun run files:purge` untuk berkas yang tidak pernah ditautkan, mengikuti `auth:purge-tokens`; urutan cadangan di `deployment.md` (database dulu, baru isi berkas) hanya benar selama tidak ada berkas yang dihapus di antaranya, jadi sesuaikan. Lalu checkpoint Langkah 1–3 dan rilis v6.1.0.

**Selesai bila**:

- [x] Berkas dikirim dengan jenis hasil pemeriksaan, `nosniff`, dan `attachment`, kecuali gambar dan PDF yang diminta tampil; nama asli dengan huruf non-Latin atau tanda kutip aman di header
- [x] Pengguna lain mendapat 404 di metadata, isi, dan pembuatan tautan
- [x] Tautan yang diubah satu huruf, kedaluwarsa, atau dipakai untuk berkas lain ditolak dengan jawaban yang sama
- [x] `files:purge` tidak menyentuh berkas yang tertaut, dan aman bila penautan terjadi bersamaan
- [x] Unduhan besar dialirkan, tidak dimuat ke memori
- [x] Unggahan yang terputus saat disimpan (server mati, S3 yang selesai setelah batas waktu) tidak terlihat siapa pun, dan `files:purge` menghapus baris beserta isinya (bagian yang tertinggal di S3 dihapus aturan lifecycle bucket)
- [x] `openapi:update` dan review; gate hijau; panduan frontend untuk unggah dan tautan ditulis

### Langkah 4 — Ekspor Excel dan CSV

**Langkah**: `setup --no-files` juga harus merapikan `bun.lock`, karena ini langkah pertama yang membawa dependency (`dependencies` di entri `FEATURES` sudah ada, `package.json` sudah dirapikan, tetapi hanya `dependencies`: paket khusus test di `devDependencies` belum dihapus `--no-files`). `src/core/files/spreadsheet/` di atas D135. Sumbernya baris per halaman dari repository (cursor D120), jadi lingkup pemilik dan filter daftar tetap berlaku. Contoh: ekspor `project-tasks` dengan filter yang sama seperti daftarnya.

**Selesai bila**:

- [x] Ekspor 50.000 baris tidak menahan server lebih dari 50 ms, dan memorinya tidak naik mengikuti jumlah baris
- [x] Kegagalan di tengah pengiriman memutus koneksi, sehingga pemakai tidak menerima berkas yang tampak utuh, dan tercatat di log
- [x] Teks yang diawali `=`, `+`, `-`, `@` tidak menjadi rumus, juga di CSV
- [x] Desimal (R99) dan waktu (zona yang diminta) benar; angka di atas 15 digit ditulis sebagai teks, karena Excel membulatkannya
- [x] Jumlah baris berbatas, dan batasnya dijawab 400 sebelum pengiriman dimulai
- [x] Hasilnya dibuka `read-excel-file` di test, bukan hanya oleh pustaka yang menulisnya

### Langkah 5 — Pelaksana pekerjaan berat dan impor Excel

**Langkah**: pelaksana umum di `src/core/files/job/`: satu proses anak per pekerjaan, tanpa variabel lingkungan dan tanpa database, dengan jumlah bersamaan, panjang antrean, batas waktu, dan batas memori dari konfigurasi. Antrean penuh = 503 dengan `Retry-After`. Impor: anak hanya mengubah berkas menjadi baris; server memeriksanya dengan Zod dan menyimpannya dengan `createManyForParent` (D122: semua atau tidak sama sekali). Templat dibuat dari definisi kolom yang sama. Lalu checkpoint Langkah 4–5 dan rilis v6.2.0.

**Selesai bila**:

- [x] Excel jahat dari *Hasil pengukuran* dihentikan pada batas memorinya, dijawab 400, dan server tetap melayani
- [x] Anak yang macet, mati mendadak, atau menulis terlalu banyak ditangani, dan tidak ada proses yang tertinggal, juga saat server dimatikan (D85)
- [x] Di luar Linux batas memori tidak tersedia: dikatakan di log dan di dokumen, batas lainnya tetap berlaku
- [x] Baris yang salah disebut nomor baris dan kolomnya, paling banyak 100 (D96), dan tidak ada yang tersimpan
- [x] Templat yang diunduh, diisi, dan diunggah kembali diterima tanpa perubahan
- [x] Diuji juga di image Alpine lewat job CI `docker` (`test/docker/jobs-in-image.test.ts`; hijau di PR #56)

### Langkah 6 — PDF

**Langkah**: `pdfmake` (D137) di pelaksana Langkah 5, dengan font yang ikut di repo dan akses jaringan serta berkas ditutup. Contoh: PDF satu `order` dengan rinciannya.

**Selesai bila**:

- [x] Tabel lebih dari satu halaman mengulang kepalanya dan bernomor halaman; huruf non-Latin yang didukung font tampil benar
- [x] Definisi yang menunjuk berkas lokal atau alamat jaringan ditolak
- [x] Server tidak tertahan saat PDF dibuat
- [x] Isi PDF diperiksa test (teksnya dibaca kembali), bukan hanya ukurannya

### Langkah 7 — Review penutupan

Daftar periksa `README.md`, ditambah: setiap jalan menuju isi berkas (route modul, tautan, S3 langsung, ekspor) dibaca bersama lingkup D107, dan rancangan tenancy di `decisions.md` §3 dicocokkan (kunci penyimpanan dan tabel `files` harus bisa membawa `tenant_id`).

### Langkah 8 — Dokumen akhir dan rilis

D128 dan seterusnya ke `decisions.md` §1 (yang sudah dikutip kode dipindahkan sebelum v6.1.0, `README.md` butir 4); sisa Wave 4 di §3 dirapikan; plan dihapus; rilis v6.3.0.

## Risiko

- **Berkas kiriman adalah jalan masuk serangan yang baru.** Penjaganya: jenis dari isi, gambar ditulis ulang, pembacaan Excel di proses terpisah, dan unduhan yang tidak pernah dijalankan browser sebagai halaman.
- **`hucre` masih muda.** Penjaganya antarmuka sendiri, versi terkunci, dan test silang; pengganti yang sudah diukur ada di D135.
- **Batas memori dibaca berkala, bukan dijaga sistem.** Lonjakan di antara dua pembacaan bisa melewati batas (terukur sampai 290 MB dari 256 MB), jadi batas container tetap perlu.
- **`disk` dengan lebih dari satu server** membuat berkas hanya ada di salah satunya. Ditulis di `deployment.md`; aplikasi tidak bisa mendeteksinya sendiri.
- **Angka di atas dari satu laptop** dan tanpa beban lain. Kriteria selesai memakai batas yang longgar terhadapnya.

## Pertanyaan terbuka

| Tanggal | Pertanyaan | Dijawab sebelum |
|---|---|---|
| 2026-12-31 | Tautan S3 untuk nama panjang: tanda tangan sendiri atau nama dipendekkan. **Dijawab user 2026-12-31: (a)**, tanda tangan SigV4 ditulis sendiri | Selesai dijawab |

## Log

| Tanggal | Langkah | Catatan |
|---|---|---|
| 2026-12-27 | – | Plan disusun setelah v6.0.0. Pustaka dan mesin diukur lebih dulu; hasilnya mengubah dua dugaan di `decisions.md` §3: ekspor tidak butuh proses terpisah bila streaming, dan gambar tidak butuh pelaksana sendiri. D128–D138 diusulkan |
| 2026-12-27 | – | User menyetujui cakupan, urutan, dan D128–D132, semuanya (a). Saat dicek ulang: route tautan `disk` harus terdaftar di `PUBLIC_ROUTES`, kalau tidak dijawab 401; ditambahkan ke Langkah 3 |
| 2026-12-27 | 1 | Server S3 untuk test: Versity S3 Gateway v1.12.0 (Apache-2.0, satu program, tanpa Docker), disetujui user. Dibandingkan dengan SeaweedFS (sama hasilnya, lebih berat) dan S3Mock (tidak memeriksa tanda tangan) |
| 2026-12-27 | 1 | **Ditulis**: `src/core/files`, `src/config/files*.ts`, tabel `files` (migrasi 0015), `src/database/files`, `setup --no-files` dengan wizard, `feature:enable` untuk paket, kombinasi acceptance 3 dan 4 (sekarang membuang dan mengembalikan kedua fitur), Docker, compose, CI, `files.md`, R101; D128, D129, D131 sudah di `decisions.md` karena dikutip kode. **Berbeda dari rencana**: pembuatan tautan pindah ke Langkah 3; saat start server memeriksa penyimpanannya dan memberi peringatan; `docs-sync.test.ts` kini mengenal ID aturan tiga digit (R100 selama ini tidak diperiksa). **Hijau**: type-check, lint, depcruise, knip, `lint:setup`, `db:check`, `openapi:check`, test unit dan dokumen, `test:int` 164 dengan S3 sungguhan, test ujung ke ujung `feature:enable` di clone. **Belum dijalankan**: uji upgrade dari v6.0.0, `validate:full` utuh (termasuk coverage dan format), `build`, `docs:build`, `verify:scaffold`, acceptance, review. Layanan S3 dan volume Docker di CI baru terbukti saat PR |
| 2026-12-27 | 1 | **Uji upgrade dari v6.0.0** menurut `git-workflow.md` §1.2, dengan dua modul sendiri dan tag percobaan v6.1.0, sekali biasa dan sekali dengan `--no-files`: selisihnya masuk tanpa konflik, tidak ada file modul yang berubah, `validate:full`, `build`, `docs:build`, dan `test:int` hijau, server menyala tanpa variabel baru (di production dengan peringatan bahwa berkas tidak bisa disimpan). `feature:enable files` sesudahnya menghasilkan proyek yang sama dengan upgrade biasa, selain nama migrasinya. **Yang ditemukan dan diperbaiki**: D128, D129, dan D131 di `decisions.md` menautkan `files.md`, yang tidak ada di proyek `--no-files`, sehingga `docs-sync.test.ts` merah di sana; tautannya dicabut, seperti baris keputusan partner. Teks `bun run help` untuk `feature:enable` kini menyebut kedua fitur |
| 2026-12-27 | 1 | **Gate pada commit snapshot**: `validate:full` (1875 test), `build`, `docs:build`, `verify:scaffold`, `test:int` 164 dengan S3 sungguhan, dan acceptance `--combo a` tahap A–C di keempat kombinasi. **Belum diuji**: acceptance tahap D (tidak ada Docker di mesin ini), jadi image dengan volume dan layanan S3 di CI baru terbukti saat PR |
| 2026-12-27 | 1 | **Review terpisah, putaran 1**: 0 blocker, 6 should fix, semuanya diperbaiki: variabel `options` di resep upgrade bentrok dengan zsh; `disk` kini juga menyinkronkan folder setelah rename; aliran yang dibaca mendapat batas waktu dan 503 yang sama; `verify()` S3 menulis dan menghapus isi percobaan; keterangan tentang volume yang lupa dipasang dibetulkan; `docs-sync.test.ts` memotong ID aturan tiga digit di satu tempat lagi. Dua catatan dipindahkan ke Langkah 3 (urutan cadangan) dan 4 (`devDependencies`) |
| 2026-12-27 | 1 | **Review terpisah, putaran 2**: keenam temuan selesai; satu temuan baru dari perbaikannya, juga diperbaiki: klien yang memutus unduhan tidak lagi dicatat sebagai kegagalan penyimpanan. `disk` kini memeriksa sinkronisasi folder saat start, dan `save()` yang gagal di situ tidak menyisakan isi |
| 2026-12-27 | 1 | **Review terpisah, putaran 3: APPROVED** pada isi `d67996200efd03094270cb1a66020ab2d42e0a27` (sesudahnya hanya plan ini yang berubah). Gate lengkap hijau pada isi itu. Acceptance: kombinasi 1, 3, dan 4 lulus; kombinasi 2 gagal sekali, bukan pada test-nya (154 lulus) melainkan saat `test:int` menghapus databasenya (`permission denied to terminate process`, dugaan: autovacuum), lalu lulus saat diulang pada commit yang sama |
| 2026-12-27 | 2 | D133, D134, dan D138 disetujui, semuanya (a). **Ditulis**: `POST /files` (`src/modules/files`, `src/core/files/upload`), `BODY_LIMITS` (R102), `fileBody` di `describeEndpoint()`, `FilesRepository.attach()`, contoh `project-attachments` (migrasi 0016). **Yang mengubah rancangan**: pembatas body Hono menampung kiriman tanpa `Content-Length` di memori, sebelum login diperiksa; route di `BODY_LIMITS` karena itu dihitung sambil dibaca. Satu gambar 48 MP memakan 196 MB saat ditulis ulang, jadi paling banyak dua sekaligus. Koneksi yang putus selalu melempar `AbortError` di Bun, dengan dan tanpa `Content-Length`. **Terukur** di server sungguhan: 20 unggahan 10 MB menambah 73 MB (81 MB tanpa `Content-Length`), dan 20 gambar 12 MP 99 MB. **Berbeda dari rencana**: entri `FEATURES` mendapat `examples`, karena modul contoh ini bagian dari fitur dan juga dari contoh. **Hijau** di clone dengan kontrak yang sudah diperbarui: `validate:full` (1936 test), `build`, `docs:build`, `verify:scaffold`, dan proyek hasil `setup` dalam empat bentuk; `test:int` 171 dengan S3; enam pengaman dicabut satu per satu, masing-masing menggagalkan test |
| 2026-12-27 | 2 | User menjalankan `openapi:update` (586 perubahan, 0 BREAKING). Gate lengkap dan acceptance kombinasi 1–4 (A–C) hijau pada isi `c878169a`. **Review terpisah, putaran 1: CHANGES REQUESTED**, 0 blocker, 8 should fix, 7 catatan. Yang dicoba dijebol dan bertahan: batas body di koneksi nyata, klien yang putus, 7.500 gambar rusak, penautan bersamaan, lingkup pemilik. User memutuskan batas piksel bawaan 25 MP. Dihentikan di sini karena konteks sesi penuh |
| 2026-12-28 | 2 | **Kedelapan temuan putaran 1 diperbaiki**, dengan test. 12 pengaman dicabut satu per satu, semuanya menggagalkan test. Hijau di clone dengan kontrak yang diperbarui di sana (isi `5b11bf6b`): `validate:full` (1949 test), `build`, `docs:build`, `verify:scaffold`, `test:int` 171 dengan S3, proyek hasil `setup` dalam empat bentuk, dan acceptance kombinasi 1–4 tahap A–C (tahap D dilewati: tidak ada Docker). **Belum**: `openapi:update` oleh user, review putaran 2 |
| 2026-12-28 | 2 | User menjalankan `openapi:update`; `docs/api` sama persis dengan isi yang sudah lulus gate. **Review terpisah, putaran 2: APPROVED** pada isi `24c6de4bf94e3b170009a798ddd0f413d8417843` (sesudahnya hanya plan ini yang berubah), 5 catatan, dipindahkan ke Langkah 3. Yang dicoba dijebol dan bertahan: antrean pada koneksi nyata dengan klien yang pergi di saat acak (5.200 permintaan); gambar kecil orang lain kini menunggu 0,2 detik, bukan 11,9 |
| 2026-12-29 | 3 | PR #51 di-merge (`7511479`), branch-nya dihapus. **Ditulis**: `DownloadResponse` (R103) dan `describeEndpoint({ response: { file } })`; `FileStorage.download()` dan `link()`; tautan `disk` di `GET /files/content` dengan kunci turunan `JWT_SECRET`; `project-attachments/:id/content` dan `/link`; `files:purge`; `docs/files-guide.md`. **Yang mengubah rancangan**: `secureHeaders()` menimpa `Cross-Origin-Resource-Policy`, jadi `<img>` dari frontend beda origin akan diblokir (sekarang header milik handler dibiarkan); tanda tangan dibandingkan sebagai teks, karena base64url punya empat ejaan untuk byte yang sama; nama yang disimpan diberi akhiran yang benar. **Terukur** di server sungguhan: 10 unduhan 100 MB sekaligus menambah 55 MB, 30 klien yang pergi di tengah tidak meninggalkan berkas terbuka. **Bukti**: 20 pengaman dicabut satu per satu, semuanya menggagalkan test. **Belum**: `openapi:update` oleh user, review |
| 2026-12-29 | 3 | Isi `af4d2891` (kontrak diperbarui di clone, commit `d516f673`): `validate:full` (1991 test), `build`, `docs:build`, `verify:scaffold`, `test:int` 183 dengan S3, dan empat bentuk `setup` hijau. **Acceptance: kombinasi 2, 3, dan 4 lulus (A–C); kombinasi 1 GAGAL** di gate proyek hasil (tahap B): test sisa berkas `upload-*` melihat berkas proyek lain yang berjalan bersamaan. Penyebabnya terbaca di log, perbaikannya belum ditulis. Sesi dihentikan di sini karena konteks penuh |
| 2026-12-31 | 3 | **Test yang goyah dibetulkan**: `ownUploadFolder()` (`test/helpers/upload-folder.ts`) memberi test folder sementara sendiri. Dengan unggahan proyek lain di `/tmp`, test lama merah 8 dari 8 dan yang baru 0 dari 8. **Cacat sejenis ditemukan dan dibetulkan**: folder penyimpanan hermetic dipakai bersama semua run dan dihapus oleh run yang selesai lebih dulu (3 dari 24 run bergeser merah; sesudahnya 0 dari 72), jadi sekarang satu folder per proses, yang dihapus test yang menyimpan di sana |
| 2026-12-31 | 3 | **D140 disetujui user dan ditulis**: kolom `stored_at`, migrasi 0017 (baris lama dianggap tersimpan), `FilesRepository.markStored()`, urutan baris → isi → tanda di `FilesService.upload()`. Syarat `files:purge` tidak berubah: unggahan yang terputus tidak pernah tertaut. **Berbeda dari usulnya**: bukan satu melainkan dua perintah tulis lagi per unggahan, karena perubahan baris juga dicatat di `record_changes` (R35). Diuji dengan proses yang dimatikan `SIGKILL` tepat setelah isinya tersimpan. Delapan pengaman dicabut satu per satu, semuanya menggagalkan test; satu test unit `attach()` ternyata tidak membuktikan apa pun dan diperkuat |
| 2026-12-31 | 3 | Isi `3724e3b7` (sesudahnya hanya plan ini yang berubah), dengan `docs/api` dari pohon `ba16bad7` di clone: `validate:full` (1995 test), `build`, `docs:build`, `verify:scaffold`, `test:int` 187 dengan S3, dan empat bentuk `setup` hijau. **Acceptance kombinasi 1–4 lulus** (A–C; tahap D dilewati: Docker tidak berjalan). **Belum**: `openapi:update` oleh user, review terpisah |
| 2026-12-31 | 3 | User menjalankan `openapi:update`; `docs/api` sama dengan pohon `ba16bad7`. **Review terpisah, putaran 1: CHANGES REQUESTED** pada isi `81f057c3718b1d699079c26d918b012cbc018cb2` (sesudahnya hanya plan ini yang berubah): 1 blocker, 2 should fix, 5 catatan. Bertahan: tautan palsu dan kedaluwarsa, penyisipan header, akses pengguna lain, purge bersamaan, memori, migrasi 0017. Berhenti di sini: perbaikan blocker butuh keputusan user, dan konteks sesi penuh |
| 2026-12-31 | 3 | User memilih (a) untuk tautan S3: tanda tangan SigV4 ditulis sendiri, nama panjang tetap utuh. Seluruh Langkah 3 di-commit sementara dan di-push supaya bisa dilanjutkan di cloud. **Belum**: semua perbaikan review putaran 1 |
| 2027-01-01 | 3 | **Ketiga temuan putaran 1 diperbaiki** (di cloud), dengan test. Tautan S3: `s3-link.ts` menandatangani ulang alamat dari `Bun.S3Client` setelah nama dan jenisnya ditambahkan; dicocokkan dengan contoh resmi AWS dan dengan tanda tangan Bun, dan nama 255 huruf dibuka di server S3 sungguhan. Sisa di disk: nama sementaranya sekarang tetap (`<key>.part`), jadi `remove()` menghapusnya tanpa membaca folder; diuji dengan proses yang dimatikan di tengah `save()`. Bagian yang tertinggal di S3: aturan lifecycle diwajibkan di `deployment.md` §2. Purge: `stored_at` dikosongkan di transaksi sendiri sebelum baris dan isinya dihapus, dengan harga satu perubahan baris dan satu catatan `record_changes` lagi per berkas. Tujuh pengaman dicabut satu per satu, semuanya menggagalkan test |
| 2027-01-01 | 3 | Isi `c3d657560de9b569f6b7c7e00290b6517f53275f` (sesudahnya hanya plan ini yang berubah): `validate` dan coverage (2008 test), `build`, `docs:build`, `verify:scaffold`, `test:int` 198 dengan S3 hijau; kontrak API tidak berubah. **Review terpisah, putaran 2: APPROVED**, 0 blocker, 0 should fix, 4 catatan (di atas; yang keempat, plan ini, sudah dikerjakan). **Acceptance kombinasi 1–4 lulus** pada commit snapshot isi itu (A–C; tahap D dilewati: tidak ada Docker) |
| 2027-01-01 | 3 | PR #52 di-merge user (`37bb159`). **Checkpoint Langkah 1–3**, review terpisah: CHANGES REQUESTED, 0 blocker, 3 should fix, 7 catatan (di atas). User memilih memperbaikinya sebelum Langkah 4; perbaikan di `fix/files-checkpoint` |
| 2027-01-01 | 4 | D135 (a) disetujui user: `hucre` 1.4.0 dikunci, `read-excel-file` 9.3.35 untuk test. **Ditulis**: `src/core/files/spreadsheet/` (`spreadsheetDownload()`, `assertExportable()`, jenis kolom), `FILES_EXPORT_MAX_ROWS` (bawaan 100.000), `GET /projects/:projectId/tasks/export` di contoh `project-tasks`, `setup --no-files` kini juga membuang `devDependencies` fitur dan merapikan `bun.lock` (`withoutLockedPackages()`, diterima `bun install --frozen-lockfile` tanpa jaringan), `files.md` §9, panduan frontend §3. **Yang mengubah rancangan**: body dibaca setelah handler selesai, di luar konteks request, jadi setiap halaman dijalankan di konteks handler (lingkup pemilik membaca aktornya); `res.text()` membuang BOM CSV, test membacanya sebagai byte. **Terukur**: 50.000 baris < 50 ms tertahan (test), 500.000 baris XLSX 1,7 s / 6,6 MB tanpa kenaikan RSS, CSV 0,6 s / 30,8 MB. Usul lanjutan sesudah Langkah 8 dicatat di `decisions.md` §3 (starter `create-…`) |
| 2027-01-01 | 4 | Acceptance kombinasi 1–4 (A–C, tanpa Docker untuk D) menemukan tiga celah di proyek hasil `setup`, diperbaiki: knip melihat ekspor `src/core/files/spreadsheet` tak terpakai tanpa contoh (test kini memakai barrel-nya), D135 dikutip kode tetapi belum di `decisions.md` (sekarang di §1), dan `decisions.md` §3 menyebut `files.md §6` yang tidak ada di proyek `--no-files` (bawaan PR #53). **Review terpisah, putaran 1: CHANGES REQUESTED**, 2 blocker, 3 should fix, 7 catatan. Diperbaiki: teks seperti `#N/A` ditulis `hucre` sebagai sel error (kini inline string lewat `richText`); ekspor tanpa indeks `(project_id, created_at, id)` (migrasi 0018); `?time_zone=` menjadi `?timezone=` seperti `datetime.md`; angka negatif di atas 15 digit mendapat `'` di CSV (kini sel `digits`); dari `@x/a`, dependensi `b` tidak lagi dikira `@x/b` saat `bun.lock` dirapikan. Satu temuan ternyata tidak terjadi: log aliran yang putus tetap membawa `requestId`, karena Bun menarik body di konteks tempat ia dibuat (dibuktikan test). Catatan yang dibiarkan: rentang filter XLSX hanya baris kepala, baris yang datang antara hitungan dan halaman pertama, DST (ditulis di `files.md` §9), proyek yang dihapus di tengah ekspor |
| 2027-01-01 | 4 | **Review terpisah, putaran 2: CHANGES REQUESTED** (0 blocker, 2 should fix): teks desimal yang bukan angka biasa (`=1+1`, `1,5`, `NaN`) ikut menjadi sel `digits` dan ditulis mentah di CSV (kini sel teks, dengan kutip dan pengaman rumus); contoh di `files.md` §9 memakai `query.timeZone`. Keduanya diperbaiki. **Putaran 3: APPROVED** pada isi `e671aa3aa185ca6cc1a09519b8bf9bfec7d9262b` (sesudahnya hanya plan ini yang berubah), 1 catatan kosmetik. Gate pada isi putaran 2 dan 3: `validate`, `test:cov` (2039 test), `test:int` 181 (20 kasus S3 dilewati: tidak ada server S3 di cloud), `build`, `docs:build`, `verify:scaffold`; acceptance kombinasi 1–4 tahap A–C pada commit snapshot isi putaran 2 (tahap D dilewati: tidak ada Docker) |
| 2027-01-01 | 4 | PR #54 di-merge (rebase, CI 5/5 hijau) → `main` `505da86` |
| 2027-01-01 | rilis | **v6.1.0 disiapkan** di `chore/release-v6.1.0` atas izin user: Langkah 1–4 sebagai satu MINOR (D127). Gate pada commit rilis `83d2ecf`: `validate:full` (2039 test), `build`, `docs:build`, `verify:scaffold`, `test:int` 201 (20 kasus S3 dilewati: tidak ada server S3 di cloud), acceptance kombinasi 1–4 tahap A–C (tahap D dilewati: tidak ada Docker). **Review terpisah seluruh rentang sejak v6.0.0, putaran 1: CHANGES REQUESTED**, 0 blocker, 2 should fix (CHANGELOG tanpa pengaturan penyimpanan, penolakan token sesi S3, dan perubahan CI; komentar `exportRowLimit` di `export.ts`), 4 catatan (plan menyebut terbit sebelum tag; daftar tabrakan `--no-files` tanpa `storage/` dan `FILES_*`; `EndpointDoc.response` melebar tanpa merusak; `withFiles()` tanpa lingkup, terdokumentasi). Diperbaiki. **Putaran 2: APPROVED**, 2 catatan (daftar tabrakan di butir Files; CI `main` hijau sebelum tag), keduanya dikerjakan; sesudahnya hanya dua kalimat dokumen dan log ini yang berubah |
| 2027-01-01 | rilis | PR #55 di-merge (rebase) → `main` `7c2d322`, CI hijau. Push tag `v6.1.0` dari cloud ditolak (HTTP 403); tag dan GitHub Release menunggu user, dari laptopnya |
| 2027-01-01 | 5 | D136 (a) menurut usulnya. **Ditulis**: `JobRunner` (`src/core/files/job/`): satu proses `bun job-child.ts <job>` per pekerjaan dengan `env: {}`, pesan satu baris JSON di stdout, `FILES_JOB_CONCURRENCY`/`FILES_JOB_QUEUE_LENGTH` (antrean `WorkQueue`, yang kini juga dipakai gambar), `FILES_JOB_TIMEOUT_SECONDS`, `FILES_JOB_MAX_MEMORY_MB` (`/proc/<pid>/status` tiap 25 ms, di luar Linux dicatat sekali di log), batas keluaran, `stopAll()` saat shutdown; anak mati sendiri saat stdin-nya tertutup (server mati). Impor: `withReceivedWorkbook()`, job `read-xlsx` (`hucre` `streamXlsxRows`, lembar pertama, sel di atas 32.767 karakter ditolak), `readSpreadsheetImport()` (kepala kolom, jenis kolom seperti ekspor, skema DTO, `details` per sel `B3`, paling banyak 100), `importTemplateDownload()`; `FILES_IMPORT_MAX_ROWS` (bawaan 10.000); tujuh kode error baru. Contoh: `POST /projects/:projectId/tasks/import` dan `GET …/import/template`. **Yang mengubah rancangan**: pesan error yang dibaca server dari `onMessage` yang melempar mematikan anak; anak tidak boleh mengimpor konfigurasi (di prosesnya tidak ada env), jadi jenis `Job` di berkas sendiri. **Terukur** di cloud (Linux): Excel jahat dihentikan di 256 MB setelah ~0,4 s (puncak terbaca 269–274 MB), event loop server tertahan < 50 ms selama itu; proses anak mulai dan selesai ~25 ms |
| 2027-01-01 | 5 | **Review terpisah, putaran 1: CHANGES REQUESTED** pada isi `cc43997e` (1 blocker, 2 should fix, 8 catatan). Acceptance pada snapshot isi itu: kombinasi 2 dan 3 lulus (A–B), 1 dan 4 gagal di knip proyek hasil (ekspor `readSpreadsheetImport`/`importTemplateDownload` tak terpakai tanpa contoh; test kini memakai barrel-nya). Diperbaiki: baris berisi spasi tidak lagi menghabiskan batas baris `hucre` sehingga impor di atas batas terpotong diam-diam (blocker; job kini melewati baris kosong dan menghitung sendiri); batas diam Bun 10 detik mendahului batas job (`waitForJobs()` di route, `abandoned` dicatat); batas keluaran tumbuh dengan baris dan kolom; satu pesan dibatasi `maxLineBytes` sebelum di-parse; nilai di kolom tanpa kepala disebut selnya; job yang selesai tanpa `{ end: true }` dihitung crash; alasan penolakan buku kerja dicatat; contoh `files.md` §10 dibetulkan; entry job yang hilang dicatat |
| 2027-01-01 | 5 | **Review terpisah, putaran 2: CHANGES REQUESTED** pada isi `fa59b37e` (0 blocker, 2 should fix, 3 catatan); acceptance pada isi itu: kombinasi 2 dan 3 lulus (A–B), 1 dan 4 gagal di knip proyek hasil (`waitForJobs` diekspor tanpa pemakai). Diperbaiki: batas diam Bun kini diangkat `readSpreadsheetImport()` setelah buku kerja tiba, bukan sebelum unggahan (klien yang diam di tengah unggahan tetap diputus Bun), dan tidak diekspor lagi; job mengirim sel templat saja ditambah letak sel pertama yang berisi di luarnya, jadi kepala atau nilai di kolom jauh di luar templat tetap ditolak dan disebut selnya; kepala harus baris pertama lembar; test `maxLineBytes` kini gagal tanpa batas itu |
| 2027-01-01 | 5 | **Review terpisah, putaran 3: APPROVED** pada isi `dc14f82b` (0 blocker, 0 should fix, 2 catatan). Catatan 1: peninjau mengukur bahwa Bun 1.5.0 memutus permintaan yang diam 10 detik hanya selama body-nya masih datang; handler yang sudah membaca body-nya dan menunggu 25 s tetap menjawab (dicek ulang sendiri: 13 s, dengan dan tanpa membaca body). Jadi `waitForJobs()` tidak berguna dan dihapus; should fix putaran 1 nomor 2 ternyata tidak terjadi, kalimatnya di `files.md` §11 dibetulkan. Catatan 2 (komentar terlalu panjang) dirapikan. Acceptance pada isi `dc14f82b`: kombinasi 1–4 lulus tahap A–B; tahap C dilewati karena database `.env.dev` belum dibuat |
| 2027-01-01 | 5 | **Review terpisah, putaran 4** (penghapusan `waitForJobs()`, isi `cf7e9224`): CHANGES REQUESTED, 1 should fix: kalimat di `files.md` §11 terlalu luas, karena permintaan **tanpa** body (`GET`, `POST` kosong) tetap diputus Bun setelah 10 detik (diukur peninjau). Kalimatnya dibatasi pada permintaan dengan body, dan catatan untuk `GET` yang menjalankan job (PDF Langkah 6) ditambahkan ke `decisions.md` §3. Hanya dokumen; diperiksa sendiri |
| 2027-01-01 | 5 | Gate pada isi akhir: `validate`, `test:cov` (2096 test), `build`, `docs:build`, `verify:scaffold`, `test:int` 186 (20 kasus S3 dilewati: tidak ada server S3 di cloud). Acceptance kombinasi 1–4 **lulus tahap A–C** pada commit snapshot isi `cf7e9224` (sesudahnya hanya dokumen); tahap D dilewati: tidak ada Docker. Image Alpine dibuktikan job CI `docker` di PR |
| 2027-01-01 | 5 | PR #56 di-merge (rebase) → `main` `661960b`, CI 5/5 hijau, termasuk langkah `docker` yang menjalankan job di image Alpine |
| 2027-01-01 | 4–5 | **Checkpoint Langkah 4–5**, review terpisah pada `661960b` (isi `e6fc7cd3`): CHANGES REQUESTED, 0 blocker, 5 should fix, 8 catatan. Diperbaiki di `fix/files-checkpoint-4-5`: job dimulai di folder kosong miliknya sendiri (0700) dengan `--no-env-file`, karena Bun membaca `bunfig.toml` dan `.env` dari folder kerjanya walau tanpa variabel (dibuktikan peninjau: `preload` di `/tmp` bersama berjalan di job); test integrasi impor di atas batas body umum (tanpa entri `BODY_LIMITS` kini 413, dibuktikan chaos); wizard, `--no-files`, `init-project`, README, `files.md` dan peta `project-standards` menyebut ekspor, impor, dan job; catatan terbuka Langkah 4–5 ke `decisions.md` §3; plan ini. Catatan yang ikut diperbaiki: contoh `files.md` §11 dengan tiga argumen `read-xlsx`; aturan depcruise `job-child-alone` (R101); D135 menyebut test yang memakai `hucre` langsung; angka sangat kecil di sel impor kini utuh (`1e-21` bukan `0`); `ARCHITECTURE.md` §10 job `docker`; job yang menulis selain JSON dicatat sebagai error dengan stderr-nya. Ke `decisions.md` §3: rentang filter XLSX, ekspor yang tidak berhenti di batas hitungannya, route contoh `project-tasks` di panduan, dan daftar job yang hanya ada di `src/core` |
| 2027-01-01 | 4–5 | Perbaikan checkpoint, **review terpisah putaran 2: CHANGES REQUESTED** (isi `1c3927c7`, 1 should fix): folder job tertinggal di `/tmp` bila server mati saat job berjalan (test server yang dibunuh meninggalkan satu tiap kali jalan); kini job menghapus folder kosong `job-…` miliknya sendiri saat stdin-nya tertutup, dan test itu memakai `TMPDIR` sendiri. Acceptance kombinasi 3 gagal di `docs-sync`: kalimat baru `decisions.md` §3 menyebut `files-guide.md §3` dan `files.md §9`, yang tidak ada di proyek `--no-files`; dirumuskan tanpa nomor bagian. **Putaran 3: CHANGES REQUESTED** (isi `44d96ec0`, 1 should fix): CHANGELOG menulis *Security* dan *Fixed* untuk kode yang belum pernah dirilis; dilebur ke butir *Added*. Catatan ikut diperbaiki: `rmSync` folder job tidak lagi bisa menutupi hasil job, `leaveWorkDir()` hanya menghapus folder `job-…` yang kosong (dengan test), pembersihan test di `finally`. **Putaran 4: APPROVED** pada isi `336b273f` (2 catatan, boleh dibiarkan: server test tetap hidup bila sebuah `expect` gagal sebelum `kill`; `rmSync` saat spawn gagal tidak dijaga). Gate pada isi itu: `validate:full` (2098 test), `build`, `docs:build`, `verify:scaffold` dan `test:int` 187 (20 S3 dilewati) pada isi sebelumnya yang hanya berbeda di job dan CHANGELOG; acceptance kombinasi 1–4 tahap A–C lulus pada `ac0ba4f` (D tanpa Docker), diulang pada commit rilis |
| 2027-01-01 | 4–5 | PR #57 di-merge (rebase) → `main` `329da10`, CI 5/5 hijau, termasuk langkah `docker` dengan folder kerja job yang baru di image Alpine |
| 2027-01-01 | rilis | **v6.2.0 disiapkan** di `chore/release-v6.2.0` atas izin user (otomasi 2027-01-01): Langkah 5 dan perbaikan checkpoint Langkah 4–5 sebagai satu MINOR (D127). Gate pada commit rilis `3e6a073`: `validate:full` (2098 test), `build`, `docs:build`, `verify:scaffold`, `test:int` 187 (20 kasus S3 dilewati: tidak ada server S3 di cloud), acceptance kombinasi 1–4 tahap A–C (tahap D dilewati: tidak ada Docker). **Review terpisah rentang sejak v6.1.0 (`7c2d322..3e6a073`, isi `be3cec72`): APPROVED**, 0 blocker, 0 should fix, 5 catatan: tiga kalimat CHANGELOG (kode error baru di kontrak, ukuran memori dan kebutuhan `src/` untuk job, batas body impor) dan dua di plan ini, semuanya dikerjakan; sesudahnya hanya CHANGELOG dan plan ini yang berubah |
| 2027-01-02 | 6 | D137 (a) menurut usulnya (teks Langkah 6 yang disetujui menyebut `pdfmake`), dijalankan otomatis atas izin user. **Ditulis**: job `write-pdf` (`src/core/files/pdf/write-pdf-job.ts`): definisi dibaca dari berkas JSON milik server (folder 0700), `setUrlAccessPolicy(() => false)` dan `setLocalAccessPolicy` yang hanya membuka font, PDF dikirim per 48 KB base64; `pdfDownload()` menyatukannya di memori sebelum jawaban dimulai (bawaan paling besar 20 MB); `PdfDefinition` dengan baris `header`/`footer` berisi `{page}` dan `{pages}`; `withoutIdleLimit()` untuk `GET` yang menunggu job; dua kode error baru (`ERR_FILE_PDF_TOO_LARGE`, `ERR_FILE_CLIENT_GONE`); contoh `GET /orders/:id/pdf?timezone=`; `files.md` §12, panduan frontend §5, D137 di `decisions.md` §1. **Berbeda dari rencana**: fontnya Roboto dari paket `pdfmake` yang dikunci, bukan berkas TTF yang disalin ke repo, supaya tidak ada biner 640 KB yang berubah terpisah dari pustakanya; tempat font lain ditulis di `files.md` §12. `pdfmake` 0.3.16, bukan 0.3.17 yang terbit hari itu. **Yang mengubah rancangan**: fungsi tidak bisa lewat JSON, jadi nomor halaman ditulis job dari baris teks; Bun memeriksa batas diamnya kira-kira tiap 4 detik, jadi test memakai `idleTimeout: 2` dan kerja 5,5 s; `drizzle-kit/api` menambah `Array.prototype.random` yang membuat pdf.js menolak jalan di suite integrasi (helper test menyembunyikannya). **Terukur** di cloud (Linux, Bun 1.5.0, sejak panggilan sampai byte terakhir): 1 baris 0,16 s, 1.000 baris 0,3 s / 114 KB, 10.000 baris 1,3 s / 1 MB; server tertahan paling lama 6 ms |
| 2027-01-02 | 6 | **Review terpisah, putaran 1: CHANGES REQUESTED** pada isi `dea2617c` (1 blocker, 1 should fix, 7 catatan). Acceptance pada isi itu: kombinasi 2 dan 3 lulus (A–C), 1 dan 4 gagal di knip proyek hasil (`withoutIdleLimit` tak terpakai tanpa contoh; test-nya kini memakai barrel). Diperbaiki: `bun run setup` bawaan meninggalkan `orders-pdf.int.ts` setelah `orders` dihapus (blocker; kini di entri contoh `orders` di `scripts/setup.ts`); `maxBytes` hanya tepat sampai satu potongan (kini byte dihitung saat tiba); sumber berupa angka dan `data:` yang bukan base64 lolos dari kebijakan pdfmake; kasus `write-pdf` di test image Alpine; catatan `pdf-*` yang tertinggal. **Putaran 2** (isi `da6c100d`): pemeriksaan sumber terlalu luas (gaya bernama `image` ditolak). Acceptance kombinasi 1–4 lulus tahap A–C pada snapshot isi itu (D tanpa Docker). **Putaran 3** (isi `f64dc5e4`): pemeriksaan yang ditulis ulang masih bisa dilewati (entitas bernama di SVG, `BASE64` huruf besar, baris baru sebelum `;base64,`), walau folder kerja yang kosong mencegah berkas terbaca. Dua putaran perbaikan tanpa APPROVED, jadi ditanyakan ke user; **user memilih menjaga pembacaan berkas job** (2027-01-02): selama pdfmake menata, pembaca `node:fs` dan `fetch` di proses job hanya membuka font dan data pdfkit (`guardReads()`, `mayRead()`), dan pemeriksaan sumber di definisi dihapus. Tanpa penjaga itu sepuluh test penolakan gagal |
| 2027-01-02 | 6 | **Review terpisah, putaran 4: APPROVED** pada isi `66e986ce0f0f0e75b04af4995f4963551e762632` (sesudahnya hanya log ini yang berubah), 0 blocker, 0 should fix, 5 catatan yang boleh dibiarkan: `mayRead()` memeriksa path yang sudah di-`resolve()` sedangkan pembaca asli menerima yang mentah (symlink lalu `..`, tanpa jalan keluar yang ditemukan); penjaga bergantung pada build CommonJS pdfkit, yang membaca `fs` saat dipanggil (test penolakan menjadi penandanya); penjaga tidak bisa bertumpuk; spy `fetch` di test tidak lagi melihat panggilan; satu baris JSDoc terlalu panjang. Gate pada isi itu: `validate:full` (2149 test), `test:int` 190 (20 kasus S3 dilewati: tidak ada server S3 di cloud), `build`, `docs:build`, `verify:scaffold`, test image lokal; acceptance kombinasi 1–4 tahap A–C lulus pada isi putaran 2 (`da6c100d`; sesudahnya hanya job PDF, test, dan dokumen yang berubah), tahap D dilewati: tidak ada Docker |
| 2027-01-02 | 7 | **Review penutupan** pada `74bbc7d` (isi `288440c9`), tiga peninjau terpisah per bidang (penyimpanan dan jalan menuju isi berkas; ekspor, impor, job, dan PDF; keputusan, dokumen, kontrak, dan proyek turunan): 0 blocker, 5 should fix, 17 catatan. Semua jalan menuju isi berkas (route modul, tautan `disk`, tautan S3, unggah dan tautkan, purge) dibaca bersama lingkup D107 dan bertahan; lima bentuk `setup` dicoba di clone. Gate pada isi itu: `validate:full`, `build`, `docs:build`, `test:int` 190 (20 S3 dilewati), `verify:scaffold`. **Diperbaiki** di `fix/files-closing-review`: rancangan tenancy di `decisions.md` §3 kini menyebut berkas (purge tanpa lingkup tidak menemukan apa pun di bawah policy yang fail-closed, butir (f); override `rowScope()`/`scopeValues()` tanpa `super`, butir (g)); `files.md` §11 tidak lagi menjanjikan isolasi yang tidak ada (job tidak diberi secret, tetapi berjalan sebagai pengguna server); yang tidak masuk Wave 4 (presigned PUT, pemindai virus, job latar, Word/tanda tangan/HTML, HEIC) kini di §3; komentar kode tanpa "wave 4 step N". Catatan yang ikut dikerjakan: impor yang ditinggal klien setelah buku kerjanya tiba menjawab `ERR_FILE_CLIENT_GONE` seperti PDF (kontrak: 1 perubahan safe, `openapi:update`); test integrasi proyek yang dihapus menyembunyikan lampirannya (chaos: tanpa syarat `deleted_at` induk gagal); kasus penolakan PDF di test image yang hanya ditangkap penjaga job (chaos: gagal tanpa penjaga); pemeriksaan "tidak mengambil apa pun" kini menghitung permintaan di server test (chaos: gagal tanpa kedua penjaga); `project-setup.md` §4.1, skill `init-project`, `CONTRIBUTING.md`, CHANGELOG. Catatan lain ke §3 (job bukan sandbox, folder sementara saat shutdown, tiga catatan penjaga PDF putaran 4, antrean job per server, penanda bucket S3, tautan S3 nama CJK, proyek dihapus di tengah ekspor, dua kombinasi acceptance, dua celah test job). Untuk Langkah 8: D138, butir Wave 4 di §3. Di luar cakupan: peringatan `--no-partner` di wizard (sudah di §3). **Review perbaikan: APPROVED** pada isi `f7cd2b80` (0 blocker, 0 should fix, 3 catatan: nama kasus SVG dan `hostname` server test dibetulkan; contoh 400 impor di `docs/api` kini `ERR_FILE_CLIENT_GONE` karena generator memilih kode pertama menurut abjad, sama seperti route PDF, dibiarkan; baris log ini). Gate pada isi itu: `validate:full` (2152 test), `build`, `docs:build`, `test:int` 191 (20 S3 dilewati), `verify:scaffold`; acceptance kombinasi 1–4 lulus tahap A–C pada `b0784c3` (sesudahnya hanya baris log ini), tahap D dilewati: tidak ada Docker, dibuktikan job CI `docker` |
