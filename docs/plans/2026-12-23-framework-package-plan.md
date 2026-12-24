# Plan — Paket framework (Wave 1)

| Atribut | Nilai |
|---|---|
| Status | PAUSED — Langkah 1 dan 2 selesai; Langkah 3–7 ditunda sampai ada proyek yang siap memakai paket (D97) |
| Tanggal | 2026-12-23 |
| Tujuan | Memperbarui bagian dasar di sebuah proyek cukup dengan menaikkan versi paket, bukan menyalin `src/core` dan `src/database` (`decisions.md` §3, Wave 1) |

## Lanjut dari sini

**Posisi repo**: Langkah 2 selesai di branch `refactor/extension-points`, dari `main` @ `e44c844` (v3.0.0): butir 1–5 = `bd56358` sampai `e04b5ca`, T1–T7 = `afd1601`, T8 (`buildApp()`, D106) = `5b15e60`, acceptance paralel (T6) = `294cb65`. Acceptance kombinasi 1–4 lulus pada `294cb65`. Push, PR, dan merge dilakukan atas permintaan user; keadaannya dilihat di `git status -sb` dan `gh pr list`.
**Sudah diputuskan — jangan tanya lagi**: D97–D106, isi Langkah 2, hasil nilai ulang D97 (jeda), dan usul T1–T7 (disetujui 2026-12-23).
**Berikutnya**: (1) push dan PR bila diminta; job `docker` di CI (berjalan setelah PR dibuka) membuktikan tahap D, yang belum pernah diuji untuk Langkah 2; (2) setelah itu plan dijeda. Dilanjutkan dari Langkah 3 bila ada proyek yang siap memakai paket: jawab dulu nama paket dan registry (*Pertanyaan terbuka*), lalu rinci Langkah 3 bersama T9.
**Untuk setiap butir**: `test/helpers/sample-project.ts` adalah "proyek" di kriteria selesai: setiap butir menambahkan bagiannya di sana, dijalankan di proses sendiri karena file test berbagi satu proses.

**Konteks untuk sesi baru**:
- Pola fitur opsional: folder sendiri di `src/core/<fitur>/`, barrel konfigurasi sendiri `src/config/<fitur>.ts`, dan satu entri di `INBOUND_CHANNELS` (`src/app.ts`) (D103, D104). Contoh milik proyek: channel `/scanners` di `test/helpers/sample-project.ts`.
- Region `partner:start` tetap ada di `src/app.ts`, `src/config`, `src/database`, `src/permissions.ts`, `test/`, dan `scripts/`: `setup --no-partner` dan `feature:enable partner` membacanya (`scripts/lib/feature-prune.ts`). Test `feature:enable` meng-clone HEAD, jadi baru membuktikan perubahan setelah di-commit (atau di clone dari commit snapshot).
- Pemeriksa konvensi tabel: `schemaViolations()` di `test/helpers/table-conventions.ts` (bersama `sql-recorder.ts`, bahan subpath `./testing` di Langkah 3). Untuk Langkah 4: bila proyek pemakai paket tidak mengekspor `webhook_events`, entri platformnya dilaporkan usang.
- Cara menguji sebelum commit: clone sekali pakai, salin file `git ls-files -co --exclude-standard`, hapus yang ada di `git ls-files -d`, `cp -al node_modules`, lalu commit di clone itu. Di sana `verify:scaffold`, test `feature:enable`, dan `setup --no-partner` boleh berjalan paralel (satu clone masing-masing).
- `verify:scaffold` menyunting working tree sementara: jangan dijalankan bersamaan dengan gate lain. Gate lain boleh paralel.

## Keputusan

| ID | Keputusan | Opsi | Dipilih | Alasan |
|---|---|---|---|---|
| D97 | Lanjut walau belum ada proyek turunan | (a) lanjut, berhenti dan nilai ulang setelah Langkah 2 · (b) tunda sampai ada pemakai | (a) | Tidak ada proyek turunan yang ditemukan (2026-12-23), sedangkan untuk satu atau dua proyek template lebih murah. Langkah 2 berguna juga bagi template, jadi berhenti di situ tidak membuang pekerjaan. **Nilai ulang 2026-12-23**: jeda setelah T8. Belum ada proyek pemakai, uji coba di Langkah 6 bergantung pada dukungan multi-tenant (Wave 2), dan percobaan menunjukkan menunda pemindahan tidak mahal |
| D98 | Modul platform (`auth`, `users`, `rbac`, partner) ikut paket | (a) ya, di Langkah 4 · (b) hanya `core` dan `database`, modulnya tetap disalin | (a) | `src/database/rbac/` sudah memakai tabel user dan hak akses, dan perbaikan keamanan login justru yang paling perlu sampai lewat kenaikan versi. Harganya: proyek tidak bisa menyunting modul itu, jadi titik sambungnya harus cukup |
| D99 | Bentuk terbitan paket | (a) JavaScript + `.d.ts` dari `tsc`, satu file per modul · (b) sumber TypeScript | (a) | (b) memindahkan error tipe dari dalam paket ke proyek yang `tsconfig`-nya lebih ketat (21 error di percobaan, (a) nol). Tidak dibundel per subpath, supaya `db`, `transactionStorage`, dan konteks request tetap satu instance |
| D100 | `drizzle-orm`, `hono`, `postgres`, `zod` di paket | (a) `peerDependencies` · (b) `dependencies` | (a) | Dengan (b) dan versi yang berbeda, `drizzle-orm` terpasang dua kali dan tabel proyek gagal typecheck (6 error) |
| D101 | Cara modul menambah kode error | (a) `defineErrorCodes()` di `<module>.errors.ts`, mendefinisikan = mendaftarkan, seperti `configLoader` · (b) daftar tunggal yang dikirim ke `createApp()`, seperti `PERMISSION_REGISTRY` | (a) | Kode error tidak perlu disinkronkan ke mana pun, jadi daftar kedua hanya bisa tertinggal. Route tidak bisa menyebut kode tanpa mengimpor file-nya. Harganya: registry global, sehingga test yang mendaftarkan kode berjalan di proses sendiri |
| D102 | Satu laporan untuk grup platform dan proyek (D88) | (a) dua barrel: `src/config/platform` untuk `src/core` dan `src/database`, `src/config` milik proyek yang memuat keduanya lalu memeriksa sekali · (b) grup dibangun saat pertama dipakai, diperiksa sekaligus saat server mulai | (a) | Pola D88 tetap dan tidak ada objek konfigurasi yang bekerja diam-diam. (b) juga menyelesaikan "migrasi hanya dengan `DATABASE_URL`" (`decisions.md` §3), tetapi mengubah semua kode yang membaca konfigurasi saat import; tetap bisa dikerjakan belakangan. Harga (a): `src/config` harus diimpor sebelum `src/core`, dijaga test |
| D103 | Cara fitur opsional tersambung | (a) daftar eksplisit `INBOUND_CHANNELS` di `src/app.ts`, seperti `WEBHOOK_VENDORS`; rate limit, guard, `authenticate()`, dan dokumen API membaca daftar yang sama; kode error dan prefix cache tetap mendaftar sendiri · (b) semuanya mendaftar sendiri saat diimpor | (a) | Siapa yang boleh masuk harus terlihat di satu tempat; dengan (b) sebuah import bisa mengubahnya diam-diam. Konfigurasi fitur punya barrel sendiri (`src/config/partner.ts`), jadi hanya diperiksa bila fiturnya diimpor |
| D104 | Letak fitur opsional | (a) `src/core/<fitur>/`, seperti `src/core/http` · (b) `src/features/<fitur>/` | (a) | Aturan lapisan yang ada tetap berlaku dan foldernya nanti menjadi subpath `./partner`. (b) menambah satu lapisan beserta aturannya untuk satu fitur. Bagian lain `src/core` tidak boleh mengimpornya (rule `core-without-partner`) |
| D105 | Cara daftar tetap menjadi masukan proyek | (a) platform mengekspor bagiannya (`AUTH_PUBLIC_ROUTES`, `PLATFORM_APPEND_ONLY_TABLES`), proyek menyusun daftar lengkapnya, pembacanya menerima daftar itu sebagai argumen; `PUBLIC_ROUTES` ada di `src/app.ts` · (b) modul mendaftar sendiri saat diimpor · (c) penanda per rute atau per tabel | (a) | Alasan yang sama dengan D103. Tanpa daftar bawaan, daftar yang lupa dikirim menutup rute, bukan membukanya. (c) dilarang untuk rute (`auth-and-inbound.md` §2) dan mengubah D15 untuk tabel |
| D106 | Siapa memiliki urutan pipeline aplikasi | (a) `buildApp(parts)` di `src/core/app`, sedangkan `src/app.ts` hanya menyatakan bagian proyek (daftar, router, info) · (b) `createApp()` tetap di proyek dengan daftar sebagai opsi · (c) rute sebagai daftar data | (a) | Dengan (b) urutan middleware tetap disalin ke setiap proyek, padahal di sanalah default-deny dijaga. (c) mengubah format yang disunting `setup` dan `scaffold`. Proyek menyerahkan router, bukan fungsi pemasang: rute tidak bisa jatuh di luar penjaganya, dan proyek tanpa webhook tidak menyisakan parameter yang tidak terpakai. Semua bagian wajib diisi. Harganya: proyek tidak bisa menyisipkan middleware sendiri (T9) |

## Hasil percobaan

Dijalankan 2026-12-23 di clone sekali pakai dari `e44c844`: `src/core`, `src/database`, `src/config`, `src/utils` dipindah ke `packages/core` (kecuali konfigurasi vendor contoh dan tabel contoh), lalu dikemas dan dipasang di proyek di luar repo. PostgreSQL 16 dan Redis sementara dinyalakan khusus untuk ini.

| Pertanyaan | Jawaban | Bukti |
|---|---|---|
| Apakah bagian dasar bisa dipindah? | Ya, dan hampir seluruhnya mekanis | 388 file, +579 / −461, sebagian besar hanya jalur import. `tsc` bersih, 1.580 dari 1.587 test dan 72 dari 72 `test:int` lulus, `openapi:check` tanpa perubahan, `db:check` dan `build` hijau |
| 1. Bentuk terbitan | JavaScript + `.d.ts` (D99) | Proyek luar dengan `exactOptionalPropertyTypes` dan `noPropertyAccessFromIndexSignature`: 21 error dari sumber TypeScript, 0 dari `.d.ts`. Perilaku saat dijalankan sama |
| 2. Konfigurasi | Bekerja dari `node_modules`, tetapi D88 rusak sebagian | `PORT` dan variabel milik proyek sama-sama salah → yang dilaporkan hanya `PORT`, karena paket sudah berhenti sebelum grup proyek dimuat |
| 3. Tabel dan migrasi | Bekerja, migrasi tetap milik proyek | `drizzle-kit generate` membuat 11 tabel dalam satu migrasi, termasuk foreign key `widgets.owner_id` → `users.id`. Repository, `@Transactional()`, dan `record_changes` bekerja di database sungguhan |
| 4. Dependency ganda | `peerDependencies` (D100) | Lihat D100 |
| 5. Naik versi | Bekerja | 0.1.0 → 0.2.0 (satu kolom, satu tabel, satu pesan baru): hanya `package.json` dan lockfile yang diubah, `drizzle-kit generate` menghasilkan tepat dua perubahan itu, semua test lulus |
| 6. Titik sambung | Lihat Langkah 2 | Kode error milik proyek ditolak `tsc`; bila dipaksa, jawabannya 500 di `NODE_ENV=test` (`errorViolation` membaca `ERROR_CATALOG[code]` yang kosong). Tanpa `PARTNER_SECRET_KEYS` aplikasi produksi menolak jalan walau tidak memakai partner |

**Yang gagal di clone, semuanya karena alat mengacu ke lokasi lama**: 7 test (`cli-help` 2, `docs-sync`, `commit-scopes`, `safe-error`, `scaffold-wizard`, `feature-enable`), `verify:scaffold`, `lint:setup`, dan `knip`. `lint` hanya punya 16 pelanggaran format akibat jalur import yang memanjang.

**Hijau yang menipu**: setelah dipindah, `eslint src test scripts`, aturan dependency-cruiser yang diawali `^src/`, dan coverage gate (`src/**/*.ts`) tidak lagi memeriksa kode paket. Lima test yang dibuat per file juga hilang tanpa gagal (1.592 menjadi 1.587): penjaga `configLoader` untuk dua konfigurasi vendor dan penjaga `safeErrorReport` untuk tiga skrip. Langkah 3 harus memperluas semuanya di perubahan yang sama, dibuktikan dengan chaos test.

**Workspace mengubah cara Bun memasang**: Bun 1.3 memakai linker terisolasi, jadi `types: ["bun-types"]` tidak ditemukan; `["bun"]` bekerja.

**Tidak diuji**: terbit dan memasang dari registry (hanya tarball lokal), Docker, acceptance, `setup` dan `scaffold` yang menghasilkan import ke paket, partner dan webhook di proyek luar. Skrip pemindah tidak disimpan di repo.

### Daftar isi paket

Kode proyek (modul contoh dan template `scaffold-module`) hanya memakai sekitar 55 simbol. Sekitar 125 lainnya hanya dipakai modul platform, `app.ts`, atau helper test, dan sebagian besar menjadi internal setelah Langkah 4.

| Subpath | Isi |
|---|---|
| `.` | error, `ApiResponse`, `validate` dan pembacanya, `asyncHandler`, `requirePermission`, `describeEndpoint`, field DTO, `definePermissions` / `crudPermissions`, `LocalizedMessage`, `logger`, waktu |
| `./app` | pembentuk aplikasi dan start / shutdown (isi `src/app.ts` dan `src/index.ts` yang bukan milik proyek) |
| `./config` | `configLoader`, `parseEnv`, grup konfigurasi platform |
| `./db` | repository dasar, `Transactional`, `afterCommit`, `TransactionHost`, `isUniqueViolation`, rentang dan daftar |
| `./schema` | tabel platform, `appTable`, helper kolom |
| `./http-client` | `HttpClientService`, `AccessTokenCache` |
| `./webhook`, `./partner` | fitur opsional; `./partner` membawa konfigurasi dan tabelnya sendiri |
| `./testing` | perekam SQL, aplikasi uji dengan permission, pemeriksa konvensi tabel |

## Langkah

| # | Langkah | 🔍 | Status | Commit |
|---|---|---|---|---|
| 1 | Percobaan dan daftar isi paket |  | ✅ | tidak ada (clone sekali pakai) |
| 2 | Titik sambung di struktur sekarang; nilai ulang (D97) | 🔍 | ✅ | `bd56358`–`294cb65` |
| 3 | Workspace, paket runtime, aplikasi contoh |  | ⏸ |  |
| 4 | Modul platform dan partner ikut paket (D98) | 🔍 | ⏸ |  |
| 5 | Paket CLI, preset lint, aturan agen; `setup` dan `scaffold` disesuaikan |  | ⏸ |  |
| 6 | Terbit uji coba, dipakai proyek nyata |  | ⏸ |  |
| 7 | Review penutupan (`README.md` → *Review checkpoints*), panduan pindah, rilis | 🔍 | ⏸ |  |

Legenda: ⬜ belum · 🔄 dikerjakan · 👀 menunggu review · ✅ selesai · ⏸ ditunda

Berlaku untuk semua langkah: kontrak API (`docs/api/`) tidak berubah, dan `main` tetap bisa dirilis setelah setiap langkah. Rincian langkah N+1 ditulis setelah langkah N selesai.

### Langkah 1 — Percobaan dan daftar isi paket

**Langkah**: di clone sekali pakai, bagian dasar dipindah ke paket workspace, aplikasi memakainya lewat nama paket, lalu paket itu dipasang dari tarball di proyek di luar repo. Tidak ada perubahan di `src/`.

Pertanyaan yang harus terjawab:

1. Bentuk terbitan: sumber TypeScript atau JavaScript + `.d.ts`?
2. Konfigurasi yang dibaca saat import: masih bekerja dari dalam `node_modules`, dan masih satu laporan untuk semua kesalahan (D88)?
3. Tabel dari paket dan tabel proyek: apakah `drizzle-kit generate` di proyek menghasilkan migrasi untuk keduanya, termasuk foreign key dari tabel proyek ke tabel paket?
4. Dependency mana yang harus `peerDependencies` supaya tidak terpasang dua kali?
5. Naik versi: apakah perubahan kode dan tabel di paket sampai ke proyek tanpa menyalin kode?
6. Apa saja yang ditulis tetap di bagian dasar dan harus menjadi titik sambung?

**Selesai bila**:
- [x] Setiap pertanyaan dijawab dengan hasil yang dijalankan, bukan perkiraan
- [x] Kontrak API aplikasi di clone sama dengan `docs/api/`
- [x] Daftar isi paket (subpath dan isinya) dan daftar titik sambung untuk Langkah 2

### Langkah 2 — Titik sambung

**Langkah**: di struktur folder sekarang, tanpa workspace. Setiap butir bisa menjadi commit sendiri.

1. ✅ **Kode error dan katalog**: proyek mendaftarkan kode, status, dan artinya sendiri; dokumen API, contract guard, dan tipe ikut mengenalnya. Status mengikuti jenis errornya, jadi tidak bisa berbeda dari class yang melemparnya (D101).
2. ✅ **Konfigurasi** (D102): kesalahan grup platform dan grup proyek masuk satu laporan (D88); grup partner hanya diperiksa bila fiturnya dipakai — bagian partner dikerjakan bersama butir 3, karena file inti masih mengimpornya.
3. ✅ **Partner keluar dari file inti** (D103, D104): 29 region `partner:start` di 10 file `src/core` menjadi satu fitur yang mendaftarkan diri (kode error, pesan, prefix cache, rute, dokumen API, konteks request).
4. ✅ **Daftar tetap menjadi masukan** (D105): `PUBLIC_ROUTES`; prefix cache sudah di butir 3. `APPEND_ONLY_TABLES` dan `PERMANENT_UNIQUE_INDEXES` pindah ke butir 5, karena hanya dibaca pemeriksanya.
5. ✅ **Pemeriksa konvensi tabel** (`schema-conventions.test.ts`) menjadi fungsi yang bisa dijalankan proyek atas tabelnya sendiri, dengan dua daftar pengecualian sebagai argumen wajib (D105).

**Selesai bila**:
- [x] Sebuah test mendaftarkan kode error, grup konfigurasi, rute publik, dan tabel milik "proyek" tanpa menyunting `src/core`
- [x] `git grep "partner:start" -- src/core` kosong; proyek `setup --no-partner` tetap tanpa jejak partner
- [x] Dua grup konfigurasi yang salah, satu platform dan satu proyek, muncul dalam satu laporan
- [x] Kontrak API tidak berubah; `validate:full`, `build`, `test:int`, `verify:scaffold` hijau; acceptance kombinasi 1–4 pada commit terakhir
- [x] Checkpoint 🔍 dan nilai ulang D97 dilaporkan, lalu STOP
- [x] T8 diputuskan (D106) dan dikerjakan
- [x] Acceptance kombinasi 1–4 pada `294cb65` (T8 dan T6)

**Temuan**:

| # | Temuan | Usul |
|---|---|---|
| T1 | Satu kode error baru menghasilkan 438 baris `safe` di `openapi:check`: enum `error.code` tampil di setiap respons error setiap route. Sudah begitu untuk kode platform (D70), tetapi kini terasa di setiap proyek yang punya kode sendiri | ✅ Perubahan `safe` dan `docs` pada komponen bersama menjadi satu baris beserta jumlahnya, dan daftar hanya menampilkan item yang berubah; `BREAKING` tetap per operasi. Diukur ulang di kontrak sekarang: 514 perubahan, dari sekitar 1 MB teks menjadi 7 baris |
| T2 | `db:migrate` melaporkan kesalahan konfigurasi platform dulu, baru milik proyek (D88 rusak oleh D102): `scripts/sync-permissions.ts` memuat `src/database` sebelum modul proyek | ✅ `src/config` dimuat lebih dulu, dijaga `test/extension-points.test.ts` |
| T3 | Channel milik proyek berada di luar batas permintaan global (D29), jadi pemanggil sah tanpa batas bila guard-nya tidak membatasi sendiri; panduannya tidak menyebut ini | ✅ Ditulis di `auth-and-inbound.md` §1 dan di `InboundChannel.guard` |
| T4 | Dua channel dengan nama security scheme yang sama, atau yang bernama `bearerAuth`, saling menimpa di dokumen API | ✅ Nama ganda ditolak saat dokumen dibangun |
| T5 | `structure.md` belum menyebut rute publik dan tabel (D105); komentar `setAuthenticatedUser` masih menyebut role | ✅ Diperbaiki |
| T6 | Acceptance paralel sudah disetujui tetapi tidak tercatat di repo | ✅ Dikerjakan, dengan pertanyaan di menu: `--jobs <n>` bawaan 4, `--jobs 1` = cara sekarang; tahap Docker tetap bergantian; Ctrl+C membersihkan semua kombinasi; satu baris hidup per kombinasi; port dipesan di awal; batas `schema-drift.test.ts` 5 menjadi 30 detik; `--clean` tanpa environment menyebut bahwa database tidak diperiksa. Commit sendiri |
| T7 | Kode yang dikirim guard sebuah channel tidak dicocokkan dengan `errors` yang dinyatakannya | Backlog (`decisions.md` §3) |
| T8 | `createApp()` masih mencampur urutan middleware milik platform dengan daftar dan rute milik proyek, dan proyek contoh merakit aplikasinya sendiri tanpa melewatinya; modul `auth` dan `rbac` membaca barrel konfigurasi proyek | ✅ `buildApp()` di `src/core/app` (D106); proyek contoh memakainya, termasuk vendor webhook dan batas permintaan; `platform-config-only` mencakup modul platform |
| T9 | `AppParts` tidak punya tempat untuk middleware milik proyek dan untuk `/v2` (R19). Selama masih template, proyek bisa menyunting `src/core/app`; setelah menjadi paket tidak bisa | Dirancang bersama Langkah 3, bila ada kebutuhan nyata |

## Pertanyaan terbuka

| Sejak | Pertanyaan | Paling lambat |
|---|---|---|
| 2026-12-23 | Nama paket dan registry (paket publik) | sebelum Langkah 3 |
| 2026-12-23 | Proyek nyata untuk uji coba; dukungan multi-tenant baru ada di Wave 2 | sebelum Langkah 6 |

## Risiko

- **Alat terikat lokasi folder.** 16 file di `scripts/` (tanpa test) serta `eslint.config.mjs`, `.dependency-cruiser.cjs`, dan `knip.json` menyebut `src/core`, `src/database`, `src/config`, atau `src/utils`.
- **Beban rilis.** Paket menambah pekerjaan rilis untuk satu pemelihara; itu yang dinilai ulang setelah Langkah 2 (D97).
- **Perubahan tabel yang butuh pemindahan data.** `drizzle-kit generate` hanya menghasilkan perubahan struktur. Rilis seperti `0010_rbac.sql`, yang memindahkan isi `users.role`, butuh SQL yang ikut dikirim atau panduan. Belum dirancang; diputuskan sebelum Langkah 4.
- **Proyek tidak bisa menambal bagian dasar.** Titik sambung yang kurang berarti proyek menunggu rilis paket.

## Log

| Tanggal | Langkah | Catatan |
|---|---|---|
| 2026-12-23 | — | Plan disusun; D97 dan D98 disetujui, keduanya (a) |
| 2026-12-23 | 1 | Percobaan selesai, hasil di atas. Penyimpangan: tidak ada. D99 dan D100 diusulkan, isi Langkah 2 dirinci |
| 2026-12-23 | 2 | D99, D100, dan isi Langkah 2 disetujui. Butir 1: `defineErrorCodes()` + `errorRegistry` (D101), dibaca contract guard, dokumen OpenAPI, dan `docs/api/`; role file modul baru `errors`. 1.603 test, `test:int` 72, `verify:scaffold`, `docs:build`, dan gate lain hijau; kontrak API tidak berubah. Chaos test: empat kerusakan di registry, dokumen, dan guard tertangkap. Dicoba di salinan pada modul `orders`: semua perubahan kontrak berlabel `safe` (T1). Belum: acceptance (butuh commit, dijalankan di akhir Langkah 2) |
| 2026-12-23 | 2 | Butir 1 (`bd56358`) dan butir 2 (`6dcb505`) di-commit. Butir 2: `src/config/platform` dan barrel proyek (D102), rule `platform-config-only`. 1.607 test, `test:int` 72, `verify:scaffold`, `docs:build`, dan gate lain hijau; kontrak API tidak berubah. Chaos test: empat kerusakan tertangkap (urutan muat, barrel platform tanpa pemeriksaan, proyek di atas barrel yang salah, `core` mengimpor barrel proyek). Proyek `setup --no-partner` di salinan: typecheck, depcruise, knip, format, dan test terkait hijau. Penyimpangan: grup partner opsional pindah ke butir 3 |
| 2026-12-23 | 2 | D103 dan D104 disetujui, keduanya (a). Butir 3: `src/core/partner`, `InboundChannel` + `INBOUND_CHANNELS`, `defineCachePrefix()`, `src/config/partner.ts`, rule `core-without-partner`; pengecualian di `platform-config-only` dihapus. Contract guard: kode partner tidak lagi diizinkan di semua route; `documentsForbidden()` mengizinkan kodenya di route-nya sendiri. 1.614 test, `test:int` 72, `build`, `docs:build`, dan gate lain hijau. `openapi:update` dijalankan user: hanya urutan enam kode partner di `openapi.json` yang berubah, tidak ada perubahan kontrak. Di clone dari commit snapshot: `verify:scaffold`, test `feature:enable`, dan proyek `setup --no-partner` (tanpa jejak partner di `src/` dan `test/`, semua gate dan 1.108 test) hijau. Chaos test: sembilan kerusakan tertangkap. Penyimpangan: kode error dan prefix cache mendaftar sendiri, sedangkan rute, autentikasi, dan dokumen API lewat daftar eksplisit (D103) |
| 2026-12-23 | 2 | Butir 3 di-commit (`9472336`). D105 disetujui (a). Butir 4: `PUBLIC_ROUTES` di `src/app.ts` memuat `AUTH_PUBLIC_ROUTES` milik modul `auth`; `authenticate({ publicRoutes })` menggantikan `isPublic` dan tidak punya daftar bawaan; proyek contoh mendapat rute publik sendiri. 1.619 test, `test:int` 72, `build`, `docs:build`, dan gate lain hijau; kontrak API tidak berubah. Di clone dari commit snapshot: `verify:scaffold`, test `feature:enable`, dan proyek `setup --no-partner` hijau. Chaos test: tujuh kerusakan tertangkap. Penyimpangan: dua daftar tabel pindah ke butir 5 (disetujui) |
| 2026-12-23 | 2 | Butir 4 di-commit (`9ba3199`). Butir 5: `schemaViolations(schema, { appendOnlyTables, permanentUniqueIndexes })` di `test/helpers/table-conventions.ts`, `PLATFORM_APPEND_ONLY_TABLES` di file sendiri, dua tabel milik proyek di proyek contoh. Penjagaan baru: skema tanpa tabel dan pengecualian tanpa alasan ditolak. 1.620 test, `test:int` 72, `build`, `docs:build`, dan gate lain hijau; tabel, migrasi, dan kontrak API tidak berubah. Di clone dari commit snapshot: `verify:scaffold`, test `feature:enable`, dan proyek `setup --no-partner` hijau. Chaos test: dua belas kerusakan tertangkap. Penyimpangan: tidak ada |
| 2026-12-23 | 2 | Butir 5 di-commit (`e04b5ca`). Acceptance kombinasi 1–4 pada commit itu dijalankan user dengan `bun run env dev`: tahap A, B, dan C lulus di keempatnya (2m31s, 2m59s, 4m19s, 3m54s). Tahap D dilewati karena Docker tidak berjalan; dibuktikan job `docker` di CI setelah push |
| 2026-12-23 | 2 | Checkpoint dilaporkan: temuan T2–T8. Nilai ulang D97: jeda sebelum Langkah 3, setelah T8. Perbaikan T1–T6 dikerjakan (T6 baru dicatat), T7 ke backlog. 1.634 test, `test:int` 72, `build`, `docs:build`, dan gate `validate` hijau; kontrak API tidak berubah; `verify:scaffold` hijau di clone. Chaos test: lima kerusakan tertangkap (tiga di T1, satu di T2, satu di T4). Rancangan T8 dicoba di clone sekali pakai: test, `validate`, `verify:scaffold`, dan proyek `setup --no-partner` hijau, dengan satu baris berubah di `setup`, di `scaffold`, dan di test `scaffold`. Bentuk pertamanya (fungsi pemasang rute) gagal typecheck di proyek hasil `setup` karena parameter yang tidak terpakai, jadi proyek menyerahkan router |
| 2026-12-23 | 2 | T1–T7 di-commit (`afd1601`). D106 disetujui (a). T8: `buildApp()` di `src/core/app`, `src/app.ts` dari 270 menjadi 124 baris, `auth` dan `rbac` membaca `src/config/platform`, proyek contoh berjalan di pipeline sungguhan. 1.637 test, `test:int` 72, `build`, `docs:build`, dan gate `validate` hijau; kontrak API tidak berubah. Di clone dari commit snapshot: `verify:scaffold`, test `feature:enable`, dan proyek `setup` bawaan, `--no-partner`, serta `--keep-examples --no-partner` hijau. Chaos test: delapan kerusakan tertangkap. Temuan baru: T9. Belum: acceptance dan CI |
| 2026-12-23 | 2 | T8 di-commit (`5b15e60`). T6: `acceptance --jobs <n>` dan pertanyaannya di menu, bawaan 4. 1.646 test, `build`, dan gate `validate` hijau. Run sungguhan di clone, keempat kombinasi sekaligus dengan `--no-db`: tahap A dan B lulus dalam 4m15s; Ctrl+C pada run paralel melepas semuanya. Belum: tahap C paralel dengan database, menu jumlah di terminal sungguhan, Docker, dan CI |
| 2026-12-24 | 2 | Acceptance kombinasi 1–4 pada `294cb65` dijalankan user lewat menu, keempatnya sekaligus: tahap A, B, dan C lulus (3m51s, 3m57s, 3m43s, 4m21s; seluruhnya 4m21s). Dengan ini tahap C paralel dengan database dan menu di terminal sungguhan juga terbukti. Tahap D dilewati karena Docker tidak berjalan; dibuktikan job `docker` di CI setelah PR dibuka. Langkah 2 selesai, Langkah 3–7 ditunda (D97) |
| 2026-12-24 | 2 | Tampilan acceptance di terminal (lanjutan T6, diminta user): satu papan yang digambar ulang di tempat untuk 1–4 kombinasi (`scripts/lib/acceptance-board.ts`), plan di menu diringkas, tabel akhir muat di lebar terminal; tanpa terminal tetap satu baris per langkah. Animasi clack tidak dipakai: spinner-nya menjawab Ctrl+C dengan `process.exit(0)`, sehingga database tidak dilepas, dan dua spinner saling menimpa. 1.658 test, `validate:full`, dan `build` hijau. Run sungguhan di clone lewat menu, keempat kombinasi sekaligus dengan `--no-db`: tahap A dan B lulus dalam 3m27s; run gagal, Ctrl+C, dan pipe juga dicoba. Langkah ujinya tidak berubah. Dijalankan user di terminal asli pada `ac8af25`, keempatnya sekaligus: tahap A, B, dan C lulus dalam 4m35s. Belum: tahap D (Docker) |
