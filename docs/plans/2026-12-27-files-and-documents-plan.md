# Plan — Berkas dan dokumen (Wave 4)

| Atribut | Nilai |
|---|---|
| Status | IN PROGRESS — Langkah 1 selesai dan ditinjau (APPROVED), menunggu izin commit |
| Tanggal | 2026-12-27 |
| Tujuan | Proyek bisa menerima, menyimpan, dan membagikan berkas dengan aman, mengekspor dan mengimpor Excel, dan membuat PDF, tanpa server berhenti melayani dan tanpa menulis ulang pola itu sendiri (`decisions.md` §3, Wave 4) |

## Lanjut dari sini

**Posisi repo**: branch `feat/file-storage` (hanya lokal, tanpa commit) dari `main` @ `5b08f20`. Seluruh Langkah 1 ada di folder kerja, belum di-commit.
**Sedang dikerjakan — Langkah 1**: kode, test, dan dokumen selesai; uji upgrade, gate, acceptance (tahap A–C), dan review terpisah hijau (baris log terakhir).
**Sudah diputuskan — jangan tanya lagi**: urutan Wave 4 → tenancy → Wave 1 Langkah 3–7 (2026-12-24); irama rilis D127: yang masuk `main` tidak merusak proyek turunan, jadi setiap bagian di bawah terbit sebagai MINOR begitu selesai; cakupan, urutan, dan D128–D132, semuanya (a); server S3 untuk test: Versity S3 Gateway (2026-12-27).
**Berikutnya, berurutan**: (1) commit, push, dan PR, masing-masing setelah diizinkan; (2) di PR: job CI `integration` (S3) dan `docker` (volume) harus hijau.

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
| D133 | Mengenali jenis berkas | (a) pemeriksa sendiri untuk lima jenis (JPEG, PNG, WebP, PDF, XLSX), gambar ditulis ulang `Bun.Image` · (b) pustaka `file-type` | **(a)** | Yang diterima daftar pendek, jadi yang diperiksa juga pendek; kedua kerentanan `file-type` ada di format di luar kebutuhan atau di pembacaan ZIP. Menulis ulang gambar membuang EXIF dan data tempelan | 2 |
| D134 | Batas ukuran per route | (a) bagian `bodyLimits` di `AppParts`, terlihat di `src/app.ts` seperti `PUBLIC_ROUTES` (D105) · (b) menaikkan `HTTP_BODY_LIMIT_BYTES` | **(a)** | Batas 1 MB berlaku global sebelum route dikenali (`build-app.ts`, langkah 5). (b) membuka 10 MB juga untuk login. Bagian ini **harus opsional**: `AppParts` yang wajib membuat setiap proyek gagal type-check, jadi MAJOR (D127) | 2 |
| D135 | Pustaka Excel | (a) `hucre` di balik antarmuka sendiri · (b) `write-excel-file` + `read-excel-file` · (c) `exceljs` | **(a)** | Satu-satunya yang streaming di hasil ukur, tanpa dependency, MIT. **Risikonya**: baru sejak Maret 2026 dan satu pemelihara. Karena itu versinya dikunci, dan test membuka hasilnya dengan pustaka lain. (c) kerentanan high | 4 |
| D136 | Tempat pekerjaan berat | (a) yang membaca kiriman orang atau menahan server (impor, PDF) di proses anak; ekspor streaming dan gambar tetap di server · (b) semuanya di proses anak · (c) worker | **(a)** | Ekspor hanya menahan 15–18 ms, jadi proses anak menambah rumit tanpa hasil. Batas memori worker tidak berlaku di Bun 1.5.0 | 5 |
| D137 | Pustaka PDF | (a) `pdfmake` · (b) `pdfkit` langsung · (c) HTML lewat Chromium | **(a)** | Tabel dengan kepala berulang dan nomor halaman sudah ada, dan akses berkas serta jaringannya bisa ditutup (`setLocalAccessPolicy`, `setUrlAccessPolicy`). (b) menulis tata letak sendiri. (c) menambah browser ke image dan permukaan serangan | 6 |
| D138 | Modul contoh | (a) `project-attachments` di bawah `projects`; ekspor dan impor di `project-tasks`; PDF dari `orders` · (b) modul baru yang berdiri sendiri | **(a)** | Lampiran di bawah proyek menguji pemilik data dua tingkat (D107). Semuanya dihapus `setup` | 2 |

## Langkah

| # | Langkah | 🔍 | Status | Commit |
|---|---|---|---|---|
| 1 | Fitur `files` dan penyimpanan |  | 👀 |  |
| 2 | Unggah |  | ⬜ |  |
| 3 | Unduh, tautan, dan pembersihan → **rilis v6.1.0** | 🔍 | ⬜ |  |
| 4 | Ekspor Excel dan CSV |  | ⬜ |  |
| 5 | Pelaksana pekerjaan berat dan impor Excel → **rilis v6.2.0** | 🔍 | ⬜ |  |
| 6 | PDF |  | ⬜ |  |
| 7 | Review penutupan (`README.md` → *Review checkpoints*) | 🔍 | ⬜ |  |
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

- [ ] Satu set test yang sama lulus untuk `disk` dan `s3`; `s3` terhadap server sungguhan di CI (lihat *Pertanyaan terbuka*)
- [x] Kunci seperti `../../etc/passwd` tidak pernah keluar dari folder penyimpanan
- [x] `setup --no-files` tidak menyisakan jejak (`lint:setup`), dan `feature:enable files` mengembalikannya di proyek yang sudah berisi modul
- [x] Proyek v6.0.0 naik ke isi ini, dengan dan tanpa fiturnya, tanpa mengubah kode sendiri
- [x] Gate hijau; dokumen diperbarui di perubahan yang sama

### Langkah 2 — Unggah

**Langkah**: `POST /files` menurut D130, dengan permission `files.create`. Isi dialirkan ke berkas sementara sambil dihitung ukuran dan SHA-256-nya, dikenali jenisnya dari isi (D133), gambar ditulis ulang dengan `maxPixels`, baru disimpan. `bodyLimits` (D134). `describeEndpoint()` mendapat bentuk body biner, menggantikan catatan `openapi.md` §7. Contoh `project-attachments` (D138): menautkan berkas mengisi `attached_at` dalam transaksi yang sama.

**Selesai bila**:

- [ ] Jenis ditentukan isi: HTML bernama `foto.jpg`, atau dengan `Content-Type: image/jpeg`, ditolak 400 yang menyebut jenis yang diterima
- [ ] Ukuran berlebih = 413, juga tanpa `Content-Length`; route lain tetap 1 MB (chaos: batas dicabut → test gagal)
- [ ] Foto dengan lokasi GPS tersimpan tanpa lokasinya
- [ ] Koneksi yang putus di tengah unggahan, atau penyimpanan yang gagal, tidak menyisakan berkas sementara maupun baris
- [ ] Menautkan berkas milik orang lain, atau yang sudah tertaut, = 404 / 409
- [ ] 20 unggahan 10 MB sekaligus menambah memori di bawah 100 MB
- [ ] `openapi:check`: hanya perubahan `safe`; gate hijau; dokumen diperbarui

### Langkah 3 — Unduh, tautan, dan pembersihan

**Diputuskan di awal langkah ini**: bentuk `url` untuk `disk`. S3 memberi alamat lengkap, sedangkan aplikasi tidak tahu alamat publiknya sendiri. Pembuatan tautan dipindahkan ke sini dari Langkah 1.

**Langkah**: jawaban berkas di samping `ApiResponse` untuk `asyncHandler` dan penjaga kontrak; tautan bertanda tangan (D132), yang untuk `disk` dibuka tanpa access token, jadi route-nya didaftarkan di `PUBLIC_ROUTES` (`src/app.ts`, D105) dan hanya dijaga tanda tangannya; `bun run files:purge` untuk berkas yang tidak pernah ditautkan, mengikuti `auth:purge-tokens`; urutan cadangan di `deployment.md` (database dulu, baru isi berkas) hanya benar selama tidak ada berkas yang dihapus di antaranya, jadi sesuaikan. Lalu checkpoint Langkah 1–3 dan rilis v6.1.0.

**Selesai bila**:

- [ ] Berkas dikirim dengan jenis hasil pemeriksaan, `nosniff`, dan `attachment`, kecuali gambar dan PDF yang diminta tampil; nama asli dengan huruf non-Latin atau tanda kutip aman di header
- [ ] Pengguna lain mendapat 404 di metadata, isi, dan pembuatan tautan
- [ ] Tautan yang diubah satu huruf, kedaluwarsa, atau dipakai untuk berkas lain ditolak dengan jawaban yang sama
- [ ] `files:purge` tidak menyentuh berkas yang tertaut, dan aman bila penautan terjadi bersamaan
- [ ] Unduhan besar dialirkan, tidak dimuat ke memori
- [ ] Gate hijau; panduan frontend untuk unggah dan tautan ditulis

### Langkah 4 — Ekspor Excel dan CSV

**Langkah**: `setup --no-files` juga harus merapikan `bun.lock`, karena ini langkah pertama yang membawa dependency (`dependencies` di entri `FEATURES` sudah ada, `package.json` sudah dirapikan, tetapi hanya `dependencies`: paket khusus test di `devDependencies` belum dihapus `--no-files`). `src/core/files/spreadsheet/` di atas D135. Sumbernya baris per halaman dari repository (cursor D120), jadi lingkup pemilik dan filter daftar tetap berlaku. Contoh: ekspor `project-tasks` dengan filter yang sama seperti daftarnya.

**Selesai bila**:

- [ ] Ekspor 50.000 baris tidak menahan server lebih dari 50 ms, dan memorinya tidak naik mengikuti jumlah baris
- [ ] Kegagalan di tengah pengiriman memutus koneksi, sehingga pemakai tidak menerima berkas yang tampak utuh, dan tercatat di log
- [ ] Teks yang diawali `=`, `+`, `-`, `@` tidak menjadi rumus, juga di CSV
- [ ] Desimal (R99) dan waktu (zona yang diminta) benar; angka di atas 15 digit ditulis sebagai teks, karena Excel membulatkannya
- [ ] Jumlah baris berbatas, dan batasnya dijawab 400 sebelum pengiriman dimulai
- [ ] Hasilnya dibuka `read-excel-file` di test, bukan hanya oleh pustaka yang menulisnya

### Langkah 5 — Pelaksana pekerjaan berat dan impor Excel

**Langkah**: pelaksana umum di `src/core/files/job/`: satu proses anak per pekerjaan, tanpa variabel lingkungan dan tanpa database, dengan jumlah bersamaan, panjang antrean, batas waktu, dan batas memori dari konfigurasi. Antrean penuh = 503 dengan `Retry-After`. Impor: anak hanya mengubah berkas menjadi baris; server memeriksanya dengan Zod dan menyimpannya dengan `createManyForParent` (D122: semua atau tidak sama sekali). Templat dibuat dari definisi kolom yang sama. Lalu checkpoint Langkah 4–5 dan rilis v6.2.0.

**Selesai bila**:

- [ ] Excel jahat dari *Hasil pengukuran* dihentikan pada batas memorinya, dijawab 400, dan server tetap melayani
- [ ] Anak yang macet, mati mendadak, atau menulis terlalu banyak ditangani, dan tidak ada proses yang tertinggal, juga saat server dimatikan (D85)
- [ ] Di luar Linux batas memori tidak tersedia: dikatakan di log dan di dokumen, batas lainnya tetap berlaku
- [ ] Baris yang salah disebut nomor baris dan kolomnya, paling banyak 100 (D96), dan tidak ada yang tersimpan
- [ ] Templat yang diunduh, diisi, dan diunggah kembali diterima tanpa perubahan
- [ ] Diuji juga di image Alpine lewat job CI `docker`

### Langkah 6 — PDF

**Langkah**: `pdfmake` (D137) di pelaksana Langkah 5, dengan font yang ikut di repo dan akses jaringan serta berkas ditutup. Contoh: PDF satu `order` dengan rinciannya.

**Selesai bila**:

- [ ] Tabel lebih dari satu halaman mengulang kepalanya dan bernomor halaman; huruf non-Latin yang didukung font tampil benar
- [ ] Definisi yang menunjuk berkas lokal atau alamat jaringan ditolak
- [ ] Server tidak tertahan saat PDF dibuat
- [ ] Isi PDF diperiksa test (teksnya dibaca kembali), bukan hanya ukurannya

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
| 2026-12-27 | Kapan isi berkas dihapus setelah datanya di-soft-delete? Usul: tidak otomatis, karena datanya masih bisa dipulihkan; penghapusan tetap menunggu kebutuhan retensi | Langkah 3 |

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
