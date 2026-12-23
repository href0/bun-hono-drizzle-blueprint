# Plan — Paket framework (Wave 1)

| Atribut | Nilai |
|---|---|
| Status | IN PROGRESS — Langkah 2: butir 1 (kode error) dan 2 (konfigurasi) selesai; berikutnya butir 3 (partner) |
| Tanggal | 2026-12-23 |
| Tujuan | Memperbarui bagian dasar di sebuah proyek cukup dengan menaikkan versi paket, bukan menyalin `src/core` dan `src/database` (`decisions.md` §3, Wave 1) |

## Lanjut dari sini

**Posisi repo**: branch `refactor/extension-points` dari `main` @ `e44c844` (v3.0.0). Butir 1 dan 2 Langkah 2 di-commit, belum di-push, belum ada PR.
**Sudah diputuskan — jangan tanya lagi**: D97–D102 dan isi Langkah 2 (disetujui 2026-12-23).
**Berikutnya**: butir 3 Langkah 2 (partner keluar dari file inti, termasuk grup konfigurasinya yang opsional). Belum dimulai.
**Untuk setiap butir**: `test/helpers/sample-project.ts` adalah "proyek" di kriteria selesai: setiap butir menambahkan bagiannya di sana, dijalankan di proses sendiri karena file test berbagi satu proses.

## Keputusan

| ID | Keputusan | Opsi | Dipilih | Alasan |
|---|---|---|---|---|
| D97 | Lanjut walau belum ada proyek turunan | (a) lanjut, berhenti dan nilai ulang setelah Langkah 2 · (b) tunda sampai ada pemakai | (a) | Tidak ada proyek turunan yang ditemukan (2026-12-23), sedangkan untuk satu atau dua proyek template lebih murah. Langkah 2 berguna juga bagi template, jadi berhenti di situ tidak membuang pekerjaan |
| D98 | Modul platform (`auth`, `users`, `rbac`, partner) ikut paket | (a) ya, di Langkah 4 · (b) hanya `core` dan `database`, modulnya tetap disalin | (a) | `src/database/rbac/` sudah memakai tabel user dan hak akses, dan perbaikan keamanan login justru yang paling perlu sampai lewat kenaikan versi. Harganya: proyek tidak bisa menyunting modul itu, jadi titik sambungnya harus cukup |
| D99 | Bentuk terbitan paket | (a) JavaScript + `.d.ts` dari `tsc`, satu file per modul · (b) sumber TypeScript | (a) | (b) memindahkan error tipe dari dalam paket ke proyek yang `tsconfig`-nya lebih ketat (21 error di percobaan, (a) nol). Tidak dibundel per subpath, supaya `db`, `transactionStorage`, dan konteks request tetap satu instance |
| D100 | `drizzle-orm`, `hono`, `postgres`, `zod` di paket | (a) `peerDependencies` · (b) `dependencies` | (a) | Dengan (b) dan versi yang berbeda, `drizzle-orm` terpasang dua kali dan tabel proyek gagal typecheck (6 error) |
| D101 | Cara modul menambah kode error | (a) `defineErrorCodes()` di `<module>.errors.ts`, mendefinisikan = mendaftarkan, seperti `configLoader` · (b) daftar tunggal yang dikirim ke `createApp()`, seperti `PERMISSION_REGISTRY` | (a) | Kode error tidak perlu disinkronkan ke mana pun, jadi daftar kedua hanya bisa tertinggal. Route tidak bisa menyebut kode tanpa mengimpor file-nya. Harganya: registry global, sehingga test yang mendaftarkan kode berjalan di proses sendiri |
| D102 | Satu laporan untuk grup platform dan proyek (D88) | (a) dua barrel: `src/config/platform` untuk `src/core` dan `src/database`, `src/config` milik proyek yang memuat keduanya lalu memeriksa sekali · (b) grup dibangun saat pertama dipakai, diperiksa sekaligus saat server mulai | (a) | Pola D88 tetap dan tidak ada objek konfigurasi yang bekerja diam-diam. (b) juga menyelesaikan "migrasi hanya dengan `DATABASE_URL`" (`decisions.md` §3), tetapi mengubah semua kode yang membaca konfigurasi saat import; tetap bisa dikerjakan belakangan. Harga (a): `src/config` harus diimpor sebelum `src/core`, dijaga test |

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
| 2 | Titik sambung di struktur sekarang; nilai ulang (D97) | 🔍 | 🔄 |  |
| 3 | Workspace, paket runtime, aplikasi contoh |  | ⬜ |  |
| 4 | Modul platform dan partner ikut paket (D98) | 🔍 | ⬜ |  |
| 5 | Paket CLI, preset lint, aturan agen; `setup` dan `scaffold` disesuaikan |  | ⬜ |  |
| 6 | Terbit uji coba, dipakai proyek nyata |  | ⬜ |  |
| 7 | Review penutupan (`README.md` → *Review checkpoints*), panduan pindah, rilis | 🔍 | ⬜ |  |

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
3. **Partner keluar dari file inti**: 29 region `partner:start` di 10 file `src/core` menjadi satu fitur yang mendaftarkan diri (kode error, pesan, prefix cache, rute, dokumen API, konteks request).
4. **Daftar tetap menjadi masukan**: `PUBLIC_ROUTES`, `APPEND_ONLY_TABLES`, `PERMANENT_UNIQUE_INDEXES`, prefix cache.
5. **Pemeriksa konvensi tabel** (`schema-conventions.test.ts`) menjadi fungsi yang bisa dijalankan proyek atas tabelnya sendiri.

**Selesai bila**:
- [ ] Sebuah test mendaftarkan kode error, grup konfigurasi, rute publik, dan tabel milik "proyek" tanpa menyunting `src/core`
- [ ] `git grep "partner:start" -- src/core` kosong; proyek `setup --no-partner` tetap tanpa jejak partner
- [ ] Dua grup konfigurasi yang salah, satu platform dan satu proyek, muncul dalam satu laporan
- [ ] Kontrak API tidak berubah; `validate:full`, `build`, `test:int`, `verify:scaffold` hijau; acceptance kombinasi 1–4 pada commit terakhir
- [ ] Checkpoint 🔍 dan nilai ulang D97 dilaporkan, lalu STOP

**Temuan**:

| # | Temuan | Usul |
|---|---|---|
| T1 | Satu kode error baru menghasilkan 438 baris `safe` di `openapi:check`: enum `error.code` tampil di setiap respons error setiap route. Sudah begitu untuk kode platform (D70), tetapi kini terasa di setiap proyek yang punya kode sendiri | Laporan meringkas perubahan pada komponen bersama menjadi satu baris; diputuskan di checkpoint Langkah 2 |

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
| 2026-12-23 | 2 | Butir 1 di-commit (`bd56358`). Butir 2: `src/config/platform` dan barrel proyek (D102), rule `platform-config-only`. 1.607 test, `test:int` 72, `verify:scaffold`, `docs:build`, dan gate lain hijau; kontrak API tidak berubah. Chaos test: empat kerusakan tertangkap (urutan muat, barrel platform tanpa pemeriksaan, proyek di atas barrel yang salah, `core` mengimpor barrel proyek). Proyek `setup --no-partner` di salinan: typecheck, depcruise, knip, format, dan test terkait hijau. Penyimpangan: grup partner opsional pindah ke butir 3 |
