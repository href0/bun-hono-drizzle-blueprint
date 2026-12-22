# Plan — Gelombang 0: perbaikan keamanan dan keandalan

| Atribut | Nilai |
|---|---|
| Status | IN PROGRESS — D85–D90 disetujui user 2026-12-22; Langkah 1 ✅; Langkah 2 ✅; Langkah 3 ✅; berikutnya Langkah 4 |
| Tanggal | 2026-12-22 |
| Tujuan | Lima cacat yang sudah dipastikan diperbaiki dan masing-masing dijaga test atau gate, lalu dirilis bersama `feature:enable` (roadmap: `docs/decisions.md` §3) |

## Lanjut dari sini

**Posisi repo**: branch `feat/feature-enable` @ `4e9ad1a`, sudah di-push, belum ada PR; di atasnya `6c3fef7` plan ini (belum di-push). Pekerjaan gelombang 0 di branch `fix/wave-0`.
**Sudah diputuskan — jangan tanya lagi**: isi dan urutan gelombang (roadmap 2026-12-22); D85–D90, semuanya sesuai usulan (a).
**Berikutnya**: Langkah 4 (D88) di `fix/wave-0`.

## Konteks untuk sesi baru

- **Langkah 1 sudah di-commit** di `fix/wave-0` (`feat(scripts): fail when a schema change has no migration`), belum di-push; tidak ada yang setengah jadi.
- **Pola gate baru** (contoh: Langkah 1): logika di `scripts/lib/`, CLI tipis di `scripts/`, usage di `scripts/lib/commands.ts`, masuk `validate` **dan** satu langkah CI (R77), aturan `R…` di ARCHITECTURE §12, tabel perintah `quality-gates.md` §3, pohon `structure.md`.
- **Langkah 2 mulai dari**: `src/core/logger/logger.ts` (`redact` per path, belum ada serializer), `src/core/middlewares/error-handler.ts:79`, `src/database/transaction-host.ts:37`, `src/index.ts` (mencatat `err.message`).
- **Gate**: `validate`, `test:cov`, `build`, `docs:build` bisa dijalankan bersamaan (±1 menit). `test:int` lewat `bun run env dev test:int`. Acceptance `bun run env dev acceptance --combo a` ±10 menit, tidak boleh dua sekaligus; stage D hanya terbukti di CI.
- **Jebakan**: `git stash create` tidak memuat file baru, jadi snapshot untuk `--ref` dibuat lewat indeks sementara; perintah Bash yang menyebut nama file env ditolak hook.

## Konteks (fakta yang sudah dicek 2026-12-22)

- **Shutdown**: `src/index.ts:77` memanggil `server.stop(true)`. Uji di Bun 1.3.0: request yang sedang berjalan mendapat `ECONNRESET`; dengan `stop(false)` request selesai. `docs/standards/bootstrap.md:25` mendokumentasikan perilaku lama. `stop_grace_period` tidak diatur di compose, jadi berlaku bawaan Docker (10 detik).
- **Log**: pesan `DrizzleQueryError` memuat `params: …`. `error-handler.ts:79` mencatat `err` utuh dan `src/database/transaction-host.ts:37` mencatat `error.message`; `redact` di `logger.ts` bekerja per path, jadi tidak menyentuh teks pesan.
- **Dependency**: `bun audit` 15 (1 critical, 6 high, 6 moderate, 2 low). Yang critical (`cross-spawn` lewat `eslint`) hanya alat developer. Di produksi 4 high: `zod` (diperbaiki di 4.6.6) dan 3 di `follow-redirects` lewat `axios` (terbaru 1.16.3, di luar rentang rentan). `bun audit` mengenal `--prod`, `--audit-level`, dan `--ignore`.
- **PR Dependabot #24** (15 pembaruan minor / patch): job `verify` gagal di langkah *Lint*; penyebab persisnya belum dilihat.
- **Env**: `parseEnv` (`src/config/parse-env.ts`) melempar per grup, dan tiap `*.config.ts` membangun grupnya saat di-import, sehingga grup pertama yang salah menutupi sisanya.
- **Schema dan migrasi**: `test/migrations.test.ts` memeriksa isi migrasi, bukan kecocokannya dengan schema. Uji: `drizzle-kit generate` ke salinan `drizzle/` tidak menulis apa pun bila cocok, dan menulis satu migrasi bila schema lebih baru; di bawah satu detik, tanpa database.
- **Zod 4**: `zod-openapi` terpasang 4.2.4, versi 6 mewajibkan Zod 4. 62 file mengimpor `zod`. API yang berubah di Zod 4 dan dipakai di sini: `ZodTypeAny` (15), `.openapi(` (15), `ZodIssueCode` (7), `.passthrough()` (5), `ZodEffects` (3), `z.record` satu argumen, `.uuid()` / `.email()` / `.url()` sebagai method.

## Keputusan

Semua usulan **disetujui user 2026-12-22**.

| ID | Keputusan | Opsi | Usulan | Alasan |
|---|---|---|---|---|
| D85 | Shutdown menunggu request yang berjalan dengan batas waktu | (a) variabel `SHUTDOWN_TIMEOUT_SECONDS`, bawaan 5 · (b) konstanta di kode · (c) menunggu tanpa batas | (a) | Bersama penutupan database harus di bawah 10 detik bawaan Docker; platform lain memberi waktu berbeda. Sesudah batas, sisa koneksi diputus seperti sekarang |
| D86 | Nilai query tidak pernah masuk log | (a) serializer `err` di logger ditambah satu fungsi pesan aman untuk tempat yang mencatat `error.message` · (b) hanya di `error-handler.ts` | (a) | (b) meninggalkan `transaction-host.ts` dan pemakaian baru. Yang tetap dicatat: teks SQL dengan `$1`, kode SQLSTATE, nama constraint, stack tanpa parameter |
| D87 | Gate audit dependency | (a) CI gagal untuk `--prod --audit-level=high`, pengecualian tertulis dengan ID, alasan, dan tanggal tinjau · (b) semua dependency dan semua tingkat · (c) hanya laporan | (a) | (b) sering merah karena alat developer yang tidak ikut ke image; (c) tidak dibaca. Tidak masuk pre-push karena butuh jaringan |
| D88 | Semua kesalahan env dilaporkan sekaligus | (a) satu pemeriksaan semua grup sebelum grup pertama dipakai, melempar satu laporan gabungan · (b) grup dibangun saat pertama dipakai (sekaligus menutup backlog "migrations with only `DATABASE_URL`") | (a) | (b) mengubah cara semua konfigurasi diimpor; lebih cocok dirancang di gelombang 1 yang memang butuh titik ekstensi konfigurasi |
| D89 | Gate schema tanpa migrasi | (a) script `db:check` dijalankan di `validate` dan CI · (b) test di `test/migrations.test.ts` | (a) | Pesan yang jelas ("jalankan `bun run db:generate`") dan bisa dipanggil sendiri; ikut terbawa ke proyek turunan |
| D90 | Zod 4 dikerjakan terpisah, sesudah rilis pertama | (a) rilis A = langkah 1–6 (MINOR, `v2.2.0`), rilis B = Zod 4 · (b) satu rilis | (a) | Empat perbaikan lain tidak tertahan. Selama jeda, advisory `zod` menjadi satu-satunya pengecualian D87 dan dihapus di Langkah 7. Kelas versi rilis B ditentukan dari dampaknya ke proyek turunan |

## Langkah

| # | Langkah | 🔍 | Status | Commit |
|---|---|---|---|---|
| 1 | Gate schema tanpa migrasi (D89) |  | ✅ | `07d0fb6` |
| 2 | Nilai query tidak masuk log (D86) |  | ✅ | `47c420b` |
| 3 | Shutdown menunggu request (D85) |  | ✅ |  |
| 4 | Semua kesalahan env sekaligus (D88) | 🔍 | ⬜ |  |
| 5 | Dependency diperbarui dan gate audit (D87) |  | ⬜ |  |
| 6 | Review penutupan bagian A, lalu PR dan rilis `v2.2.0` bersama `feature:enable` | 🔍 | ⬜ |  |
| 7 | Zod 4 (D90) | 🔍 | ⬜ |  |
| 8 | Review penutupan (`README.md` → *Review checkpoints*), rilis B, tutup plan | 🔍 | ⬜ |  |

Legenda: ⬜ belum · 🔄 dikerjakan · 👀 menunggu review · ✅ selesai · ⏸ ditunda

Setiap langkah: satu aturan atau test baru dibuktikan dengan chaos test; gate `quality-gates.md` §4 hijau; dokumen di `docs/standards/` berubah bersama kodenya; lalu STOP untuk review.

### Langkah 1 — Gate schema tanpa migrasi

**Langkah**: script `db:check` membandingkan schema dengan salinan sementara `drizzle/`; masuk `validate`, CI (R77), `bun run help`, `quality-gates.md`, `database.md`, dan ARCHITECTURE §12.

**Selesai bila**:
- [ ] Schema cocok → lulus; kolom baru tanpa migrasi → gagal dan menyebut `bun run db:generate`
- [ ] Tidak pernah menulis ke `drizzle/` dan tidak menunggu jawaban saat drizzle-kit ingin bertanya (rename)
- [ ] Hijau di proyek hasil `setup` (acceptance), termasuk setelah `scaffold` + `db:generate`

### Langkah 2 — Nilai query tidak masuk log

**Langkah**: serializer `err` di `src/core/logger/`, fungsi pesan aman untuk `transaction-host.ts` dan `src/index.ts`; `logging.md`.

**Selesai bila**:
- [x] Test: error query dengan nilai contoh (email) → nilainya tidak ada di baris log mana pun, termasuk `cause`, `stack`, dan `detail` dari PostgreSQL ("Key (email)=(…)"; perlu dicek apakah ikut tercatat)
- [x] SQLSTATE, constraint, dan `requestId` tetap tercatat
- [x] Test integrasi dengan PostgreSQL sungguhan, bukan hanya error buatan

### Langkah 3 — Shutdown menunggu request

**Langkah**: urutan shutdown dipindah ke fungsi yang bisa diuji; `stop(false)` dengan batas waktu, lalu `stop(true)`; sinyal kedua langsung memutus; `.env.example`, `bootstrap.md`, `docs/deployment.md`.

**Selesai bila**:
- [x] Test dengan `Bun.serve` nyata: request lambat selesai dengan 200; koneksi baru ditolak; melewati batas → diputus dan proses tetap keluar
- [x] Koneksi keep-alive yang menganggur tidak menahan shutdown sampai batas waktu
- [x] Database dan Redis baru ditutup sesudah request selesai

### Langkah 4 — Semua kesalahan env sekaligus 🔍

**Langkah**: satu pemeriksaan semua grup sebelum dipakai; grup tetap diimpor seperti sekarang; `configuration.md`.

**Selesai bila**:
- [ ] Tiga grup salah → satu laporan memuat ketiganya, tanpa nilai
- [ ] Grup yang bergantung pada grup lain (mis. auth pada `APP_NAME`) tidak menimbulkan kesalahan turunan
- [ ] Grup baru yang lupa didaftarkan → test gagal; `setup --no-partner` tetap benar

### Langkah 5 — Dependency dan gate audit

**Langkah**: ambil isi PR #24 di branch ini dan cari penyebab gagal *Lint*; naikkan `follow-redirects`; gate audit di CI; `quality-gates.md`.

**Selesai bila**:
- [ ] `bun audit --prod --audit-level=high` hanya menyisakan advisory `zod` yang tertulis sebagai pengecualian
- [ ] Chaos: pengecualian dihapus → gate gagal
- [ ] `test:int`, `verify:scaffold`, dan acceptance `--combo a` hijau

### Langkah 6 — Review penutupan bagian A dan rilis 🔍

**Langkah**: daftar periksa `README.md` untuk langkah 1–5; sesudah disetujui: skill `update-version`, acceptance pada commit rilis, PR, CI hijau (termasuk job `docker`, yang tidak bisa dijalankan di mesin ini), tag, GitHub Release. Setiap tindakan ditanyakan dulu.

### Langkah 7 — Zod 4 🔍

**Langkah**: mulai dari spike (`zod` 4, `zod-openapi` 6, `hono-openapi` terbaru) untuk mengukur dampak ke snapshot kontrak API dan ke DTO proyek turunan; laporkan, STOP, baru migrasi penuh termasuk template scaffold.

**Selesai bila**:
- [ ] Perubahan `docs/api/openapi.json` dijelaskan satu per satu; tidak ada `BREAKING` yang tidak disengaja (`openapi:update` dijalankan developer)
- [ ] Pesan validasi `id` / `en` tetap sama
- [ ] Pengecualian audit dihapus
- [ ] Panduan pindah untuk proyek turunan di CHANGELOG

### Langkah 8 — Review penutupan 🔍

Daftar periksa `README.md`; keputusan ke `decisions.md` §1, roadmap gelombang 0 dihapus dari §3, file plan dihapus.

## Risiko

- `bun audit` bergantung pada layanan luar: advisory baru bisa membuat CI merah tanpa perubahan kode. Itu disengaja (D87), dengan pengecualian tertulis sebagai jalan keluar.
- Batas shutdown yang lebih panjang dari waktu tunggu platform tidak berguna: `docs/deployment.md` harus menyebut hubungannya.
- Zod 4 menyentuh seluruh validasi dan template scaffold; karena itu diawali spike.

## Log

| Tanggal | Langkah | Catatan |
|---|---|---|
| 2026-12-22 | 3 | `src/core/lifecycle/graceful-shutdown.ts`, `SHUTDOWN_TIMEOUT_SECONDS` (bawaan 5), R93; penutupan database dibatasi 3 detik (dulu 5) supaya total 8 detik. **Deviasi**: `stop(true)` sesudah batas tidak dipakai, karena di Bun 1.3.0 sesudah `stop(false)` ia tidak memutus apa pun dan baru kembali saat request selesai; pemutusan terjadi lewat keluarnya proses. **Temuan**: koneksi keep-alive lama masih menerima request sesudah `stop()`, sehingga klien yang sibuk (diuji dengan Node) menahan shutdown sampai batas; respons selama shutdown kini membawa `Connection: close` dan drain selesai dalam 40 ms. `test/integration/shutdown.int.ts`: server asli, `SIGTERM` saat login berjalan → 401 dari database, lalu keluar. Chaos: lima perusakan (`stop(true)`, tidak menunggu, tanpa `Connection: close`, sinyal kedua diabaikan, tanpa batas waktu) → test merah. Verifikasi: `validate`, `test:cov` (1486 test), `build`, `docs:build`, `test:int` (70 test), `verify:scaffold` hijau; acceptance `--combo a` pada snapshot isi yang sama (belum di-commit): kombinasi 1–4 lulus, stage D dilewati (tanpa Docker). |
| 2026-12-22 | 2 | `src/core/logger/error-serializer.ts`: serializer `err` / `error` dan `safeErrorMessage()` (dipakai `transaction-host.ts` dan `src/index.ts`). **Temuan**: (1) `detail` tidak ikut tercatat bila error dibungkus Drizzle, tetapi ikut bila error PostgreSQL dicatat langsung; (2) pesan PostgreSQL sendiri bisa mengutip nilai (`22P02`), jadi pesan hanya dicatat untuk kelas SQLSTATE yang aman; (3) SQLSTATE dan constraint sebelumnya **tidak** tercatat untuk error yang dibungkus, sekarang ada di `err.postgres`; (4) `logger.error(err)` tanpa pesan membuat Pino menyalin pesan mentah ke `msg` melewati serializer, ditutup dengan hook `logMethod`. Batas: teks SQL dari `sql.raw()` dan pesan yang disalin ke error baru tidak bisa disaring (`logging.md` §1.1). R59 diperluas, tanpa aturan baru. Chaos: serializer, hook, daftar kelas SQLSTATE, dan `safeErrorMessage` di `transaction-host.ts` masing-masing dirusak → test merah. Verifikasi: `validate`, `test:cov` (1480 test), `build`, `docs:build`, `test:int` (68 test), `verify:scaffold` hijau; acceptance `--combo a` pada snapshot isi yang sama (belum di-commit): kombinasi 1–4 lulus, stage D dilewati (tanpa Docker). |
| 2026-12-22 | 1 | `bun run db:check` (`scripts/db-check.ts`, `scripts/lib/schema-drift.ts`): `drizzle-kit generate` pada salinan `drizzle/` di `node_modules/.cache`, memakai `drizzle.config.ts` proyek. **Temuan**: drizzle-kit keluar dengan kode 0 walau gagal (kolom diganti nama tanpa terminal, file schema melempar error), jadi gate hanya lulus bila keluarannya menyatakan "No schema changes"; selain itu merah. R92, `validate`, CI, `bun run help`, `quality-gates.md`, `database.md` §4, `structure.md`, CHANGELOG. Chaos: kolom tanpa migrasi → `db:check` merah dengan SQL-nya; syarat "No schema changes" dilonggarkan → test merah. Verifikasi: `validate`, `test:cov` (1468 test), `build`, `docs:build`, `verify:scaffold` hijau; acceptance `--combo a` pada snapshot isi yang sama (belum di-commit): kombinasi 1–4 lulus, stage D dilewati (tanpa Docker). |
| 2026-12-22 | — | D85–D90 disetujui user, semuanya opsi (a). |
| 2026-12-22 | — | Plan disusun atas izin user. Fakta di atas diuji di folder sementara; tidak ada kode yang diubah. |
