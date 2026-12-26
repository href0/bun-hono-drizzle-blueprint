# Plan — Data dan API (Wave 2)

| Atribut | Nilai |
|---|---|
| Status | ACTIVE — Langkah 1–4 selesai (PR #37, #38, #39, #41); 1–3 terbit di v5.0.0, 4 belum dirilis. Checkpoint Langkah 2–4 selesai (PR #42). Langkah 5 di branch `feat/bulk-insert`, PR dibuka 2026-12-26: blocker putaran 1 diperbaiki; review putaran 2 CHANGES REQUESTED (0 blocker, 1 should fix); D125 dikerjakan; review putaran 3 CHANGES REQUESTED (0 blocker, 1 should fix); keputusan user (a) dikerjakan; review putaran 4 APPROVED |
| Tanggal | 2026-12-24 |
| Tujuan | Proyek bisa membatasi data per pemilik, menyimpan uang dengan tepat, membuka daftar besar dengan cepat, dan menyimpan banyak baris sekaligus, tanpa menulis ulang pola itu sendiri (`decisions.md` §3, Wave 2) |

## Lanjut dari sini

**Posisi repo**: v5.0.0 sudah terbit (`7e4dc86`, PR #40; Langkah 1–3 lewat PR #37–#39). Langkah 4 di `main` (`639ae96`, PR #41), belum dirilis. Perbaikan dari checkpoint juga di `main` (`344f781`, PR #42). Langkah 5 dikerjakan di branch `feat/bulk-insert`.
**Sudah diputuskan — jangan tanya lagi** (2026-12-24): D107–D109, D113–D118, dan D120–D121, semuanya (a); D119; D122–D125 (2026-12-25; D124: lima percobaan gagal = 500); proyek milik pengguna yang sudah dihapus dibiarkan; cakupan di bawah; urutan sesudah plan ini: Wave 4 (berkas dan dokumen), tenancy, lalu Wave 1 Langkah 3–7. Sejak 2026-12-25: `db:migrate` memakai script sendiri yang mencetak error-nya, dan rilis antara setelah Langkah 3.
**Berikutnya**: user me-merge PR Langkah 5. Lalu PR perbaikan sendiri untuk koneksi yang putus di tengah transaksi, bersama dua catatan review putaran 4 (baris log terakhir), sebelum Langkah 6 dan sebelum rilis (disetujui user 2026-12-26). Sesudah di `main`: Langkah 6, review penutupan.

## Cakupan

**Masuk**: kepemilikan data, desimal tepat + CHECK, penjaga struktur database saat start, cursor pagination, simpan massal, nomor unik yang dicoba ulang.

**Tidak masuk, tetap di `decisions.md` §3 sampai ada proyek yang butuh**:

- Kunci status di header + scaffold pengajuan. `assertParentWritable()` sudah menjaga detail dan dependent, header belum.
- Rincian satu halaman tanpa N+1 dan pencarian banyak kode referensi: polanya sudah ada (`src/modules/users/users-roles.repository.ts:15`).
- Label dua bahasa di `data`; `pg_trgm` / full-text untuk `q`; daftar lintas induk; penomoran dokumen berurutan.
- Flag scaffold untuk kepemilikan dan cursor: setelah bentuknya terbukti di modul contoh.

**Sudah ada, dihapus dari §3 di penutupan**: error dari service yang menunjuk field (`ApiErrorOptions.details`, `src/core/errors/api-error.ts:14`; dibuktikan `test/auth.e2e.test.ts:377`).

**Tenancy** tidak dikerjakan di sini. Yang disiapkan hanya titik sambungnya (D107), supaya `tenant_id` nanti memakai hook yang sama.

## Keputusan

| ID | Keputusan | Opsi | Dipilih | Alasan |
|---|---|---|---|---|
| D107 | Cara repository membatasi baris | (a) dua hook di base: `rowScope()` = kondisi SQL, seperti `parentScope()`, dan `scopeValues()` = kolom yang diisi repository saat `create` dan dibuang dari input; berlaku untuk baca, kunci, ubah, hapus, dan restore; `ChildRepository` mendapat `parentScope()` · (b) setiap modul meng-override `scoped()` · (c) filter di service | **(a)** | Override `scoped()` hanya melindungi baca: `updateById` dan `softDeleteById` mengunci lewat id saja (`base.repository.ts:164`, `:180`), dan detail hanya memeriksa header masih hidup (`child.repository.ts` `requireLiveParent`). (c) bisa terlupa di satu method. Baris di luar lingkup = 404, seperti D33 dan R74 |
| D108 | Kolom pemilik dan contohnya | (a) `owner_id` (`uuid`, FK `users.id`), diisi dari pengguna yang login, dicontohkan di `projects` beserta dua dependent-nya · (b) memakai `created_by` · (c) contoh di modul baru | **(a)** | `created_by` berisi teks aktor (`user:<id>`, `system`), tidak punya FK, dan tidak bisa dipindahtangankan. `projects` punya dua dependent, jadi jalur bertingkat ikut teruji; komentar di repository keduanya sudah menyebut kepemilikan, tetapi mencontohkan `createdBy`, jadi ikut diubah. Kontrak `projects` tidak berubah bentuk, tetapi pengguna lain kini mendapat 404; modul contoh ini dihapus `setup` |
| D109 | Siapa yang boleh melihat semua baris (admin, job) | (a) jalur terpisah: repository tanpa lingkup, dipakai service / route dengan permission sendiri · (b) permission yang melebarkan route yang sama · (c) `super_admin` otomatis melihat semua | **(a)** | Hook berjalan sinkron, sedangkan permission dibaca async (`request-context.ts`). Dengan (b) dan (c) isi jawaban satu route bergantung pada pemanggil, dan satu cabang yang salah membuka semua data. Tanpa pengguna (job, `system`), repository berlingkup menolak dengan error, bukan membuka semuanya |
| D113 | Bentuk desimal di TypeScript dan JSON | (a) string · (b) number · (c) bilangan bulat satuan terkecil | **(a)** | Number mengubah nilai sebelum sempat diperiksa (`9007199254740993.01` terbaca `…994`), jadi number di kiriman ditolak. (c) butuh kesepakatan satuan per field dan tidak cocok untuk kurs. Disamakan ke skala kolom, karena `diffRecords` membandingkan teks |
| D114 | Hitungan desimal di aplikasi | (a) SQL dan helper kecil `BigInt` · (b) pustaka desimal | **(a)** | Tanpa dependency baru. Hanya menjumlah dan membandingkan; perkalian dan pembagian menunggu kebutuhan, karena pembulatannya keputusan bisnis |
| D115 | Kolom contoh `amount` di `project_budgets` | (a) boleh kosong · (b) wajib | **(a)** | Baris lama tidak punya nilai yang benar untuk diisi, dan kiriman lama tanpa `amount` tetap diterima. CHECK menolak nilai negatif |
| D116 | Apa yang dibandingkan saat start | (a) `when` setiap entri jurnal harus ada di database; yang lebih baru diterima · (b) ditambah hash isi file | **(a)** | Identitas yang dipakai migrator sendiri. (b) menghentikan server karena komentar yang disunting |
| D117 | Migrasi yang lebih tua dari yang terakhir dijalankan | (a) `db:migrate` dan server menolak dan menyebutnya; test menjaga urutan jurnal · (b) dijalankan menyusul | **(a)** | Migrator Drizzle melewatinya tanpa pesan. (b) butuh migrator sendiri, dan SQL-nya berjalan di struktur yang berbeda |
| D118 | Tabel migrasi tidak boleh dibaca | (a) menolak start, menyebut `GRANT` yang kurang · (b) hanya memperingatkan | **(a)** | Dengan (b) penjaganya mati tanpa ada yang tahu |
| D119 | `db:migrate` yang mencetak error | script sendiri di atas migrator Drizzle | **ya** | `drizzle-kit migrate` hanya keluar dengan kode 1 |
| D120 | Bentuk `meta` daftar cursor | (a) `per_page` + `next_cursor` (`null` di halaman terakhir) · (b) ditambah `has_more` · (c) ditambah total | **(a)** | (b) mengulang isi `next_cursor`. (c) menghitung semua baris di setiap halaman: 47 ms di 200.000 baris, sedangkan halamannya sendiri 0,04 ms |
| D121 | Modul contohnya | (a) contoh baru `project-comments` · (b) mengubah daftar `project-tasks` · (c) daftar `payment-notifications` | **(a)** | (b) BREAKING: `page` dan total hilang. (c) tidak menguji pemilik data maupun waktu yang sama |
| D122 | Kegagalan sebagian saat simpan massal | (a) semua atau tidak sama sekali · (b) simpan yang berhasil, laporkan sisanya | **(a)** | Pemanggil cukup memperbaiki lalu mengirim ulang. Berlaku juga bila error-nya ditangkap di dalam transaksi, jadi memakai savepoint |
| D123 | Base yang mendapat simpan massal | (a) `BaseRepository`, `DependentRepository`, `AppendOnlyRepository` · (b) hanya `BaseRepository` | **(a)** | Tabel log paling sering menyimpan banyak baris; impor biasanya mengisi baris di bawah satu induk |
| D124 | Nomor unik yang dicoba ulang | `retryUnique(index, write)` di base: hanya index yang disebut, lima kali, tiap percobaan di savepoint, lalu `InternalServerError` | **ya** | Sesuai rancangan Langkah 5. 409 di akhir akan menyalahkan client untuk nilai yang tidak pernah ia kirim |
| D125 | Pekerjaan yang masih berjalan saat transaksinya berakhir | (a) betulkan kalimat standar saja, perbaikan di PR sendiri · (b) transaksi menunggu semua yang bergabung lalu menolak yang terlambat, di Langkah 5 | **(b)** | Savepoint dari langkah ini memperparah celah lama itu, dan kegagalannya tidak terlihat oleh siapa pun. Harganya: transaksi yang gagal menahan koneksinya sampai pekerjaan di sebelahnya selesai |

Tidak ada lagi yang menunggu keputusan.

## Langkah

| # | Langkah | 🔍 | Status | Commit |
|---|---|---|---|---|
| 1 | Kepemilikan data | 🔍 | ✅ | `2cfc44a` |
| 2 | Desimal tepat dan CHECK |  | ✅ | `3df74a8` |
| 3 | Penjaga struktur database saat start |  | ✅ | `142e120` |
| 4 | Cursor pagination | 🔍 | ✅ | `639ae96` |
| 5 | Simpan massal dan nomor unik |  | 🔄 |  |
| 6 | Review penutupan (`README.md` → *Review checkpoints*) | 🔍 | ⬜ |  |
| 7 | Dokumen akhir, keputusan ke `decisions.md`, rilis |  | ⬜ |  |

Legenda: ⬜ belum · 🔄 dikerjakan · 👀 menunggu review · ✅ selesai · ⏸ ditunda

Gate setiap langkah: `validate:full`, `build`, `test:int`, `verify:scaffold`. Langkah yang menambah migrasi atau menyentuh start aplikasi (1, 2, 3) juga acceptance `--combo a` (`quality-gates.md` §1), dijalankan user.

### Langkah 1 — Kepemilikan data

**Langkah**:

1. `BaseRepository`: `rowScope()` dan `scopeValues()` (D107), dipakai `scoped()`, penguncian, `create`, dan pembuangan input. Tanpa override, SQL yang dihasilkan sama persis dengan sekarang.
2. `ChildRepository`: `parentScope()` di `requireLiveParent`, seperti `DependentRepository`.
3. Contoh di `projects`: kolom `owner_id` + index + migrasi yang mengisi baris lama, dan satu fungsi lingkup yang dipakai `projects`, `project-tasks`, dan `project-budgets`. Komentar yang mencontohkan `createdBy` sebagai pemilik ikut diubah, juga di template (`.agents/skills/scaffold-module/references/dependent.md`, `dependent-one.md`).
4. Standar: `database.md` §6 dan `new-module.md`; aturan baru di `ARCHITECTURE.md` §12. Termasuk aturan cache: rincian yang di-cache per id melewati lingkup, jadi kuncinya memuat pemilik (pola `users.service.ts:130` tidak boleh disalin begitu saja).

**Selesai bila**:

- [x] Dua pengguna di `test:int`: pengguna kedua mendapat 404 di setiap route `projects` dan kedua dependent-nya (baca, ubah, hapus, restore), dan daftar serta totalnya tidak menghitung baris orang lain
- [x] `owner_id` dari body tidak pernah tersimpan
- [x] Detail (`ChildRepository`) di bawah header milik orang lain = 404 untuk baca dan tulis
- [x] Tanpa pengguna, repository berlingkup menolak
- [x] Chaos: lingkup dicabut dari penguncian, dari `parentScope()`, dan dari `create`; masing-masing membuat test gagal
- [x] SQL repository tanpa override tidak berubah (SQL recorder)
- [x] Gate hijau; dokumen diperbarui di perubahan yang sama

### Langkah 2 — Desimal tepat dan CHECK

**Langkah**: helper kolom desimal di `columns.ts`; field DTO yang memeriksa presisi dan skala; larangan `numeric` / `real` / `doublePrecision` mentah di file schema, seperti `timestamp(`. CHECK memakai pola yang sudah ada (`permissions.schema.ts:38`), standarnya ditulis. Contoh: `amount` di `project_budgets` dengan CHECK tidak negatif.

**Selesai bila**:

- [x] Nilai yang tidak tepat dalam angka JavaScript (misalnya `0.1` + `0.2`, atau lebih dari 2^53) kembali utuh dari database dan API
- [x] `12.5` dan `12.50` tidak tercatat sebagai perubahan di `record_changes`: `diffRecords` membandingkan teks
- [x] Skala atau presisi berlebih = 400 yang menyebut field-nya, bukan pembulatan diam-diam
- [x] Gate hijau; dokumen diperbarui

### Langkah 3 — Penjaga struktur database saat start

**Langkah**: sebelum pemeriksaan permission (`src/index.ts:37`), bandingkan `drizzle/meta/_journal.json` (sudah ikut di image runner) dengan tabel `drizzle.__drizzle_migrations`. Yang kurang → server menolak jalan dan menyebut nama migrasinya.

Dua hal yang harus dijaga:

- **Database lebih baru diterima**: `deployment.md:37` menjalankan migrasi saat versi lama masih melayani.
- **Setiap entri diperiksa, bukan hanya yang terakhir**: migrator Drizzle hanya melihat migrasi terakhir, jadi migrasi dari branch lain dengan waktu lebih lama dilewati tanpa pesan.

**Selesai bila**:

- [x] `startup.int.ts`: database kosong, kurang satu migrasi, dan migrasi yang terlewat di tengah → menolak dengan nama migrasinya; database lebih baru → jalan
- [x] Peran database tanpa hak baca ke skema `drizzle` mendapat pesan yang menjelaskan masalahnya
- [x] Gate hijau; `deployment.md` dan `bootstrap.md` diperbarui

### Langkah 4 — Cursor pagination

**Langkah**: daftar cursor di samping `findList` (`page` / `per_page` tidak berubah). Urutannya satu kolom yang tidak boleh kosong ditambah `id`; cursor buram berisi nilai urut dan `id`, terikat pada urutannya. Envelope `meta` baru dan dokumen OpenAPI-nya. Lingkup dan filter tetap diterapkan di setiap halaman, jadi cursor buatan orang lain tidak membuka data.

**Selesai bila**:

- [x] Baris baru yang masuk di antara dua halaman tidak membuat baris terulang atau terlewat, termasuk baris dengan waktu yang sama
- [x] Cursor rusak atau dari urutan lain = 400, bukan 500
- [x] `EXPLAIN` di database lokal: halaman dalam memakai index, bukan membaca semua baris
- [x] `openapi:check`: hanya perubahan `safe`; `openapi:update` dijalankan user. Ikut di sana: dokumentasi `PUT …/budget` menyebut bahwa `amount` yang tidak dikirim tetap dan `null` mengosongkan (catatan review Langkah 2)
- [x] Gate hijau; `http-contract.md` §8 dan `database.md` §6 diperbarui

### Langkah 5 — Simpan massal dan nomor unik

**Langkah**: `createMany()` di `BaseRepository`, dipecah menurut batas parameter driver (`postgres` menolak mulai 65.534, di bawah batas PostgreSQL 65.535) dalam satu transaksi, dengan aktor dan `scopeValues()` yang sama seperti `create`. Lalu helper untuk mencoba ulang nilai buatan aplikasi: hanya untuk index unik yang disebut, dengan batas percobaan.

Pelanggaran unik membatalkan transaksi PostgreSQL, sedangkan `TransactionHost.run` bergabung ke transaksi yang ada. Jadi percobaan ulang memakai savepoint, dan pekerjaan `afterCommit` di dalamnya tetap menunggu commit terluar.

**Selesai bila**:

- [x] Jumlah baris yang melewati batas parameter tersimpan; satu baris gagal → tidak ada yang tersimpan
- [x] Nomor bentrok dicoba ulang di dalam `@Transactional()` tanpa merusak transaksi; bentrok di index lain (misalnya email) langsung 409
- [x] Nomor unik per lingkup bekerja: dua pemilik boleh memakai nomor yang sama (dipakai tenancy nanti)
- [ ] Gate hijau; dokumen diperbarui

### Langkah 6 — Review penutupan

Daftar periksa `README.md`, ditambah: keenam bagian dibaca bersama lingkup D107 (cursor, simpan massal, cache), dan rancangan tenancy di `decisions.md` §3 dicocokkan dengan hook yang jadi.

### Langkah 7 — Dokumen akhir dan rilis

D107 dan seterusnya ke `decisions.md` §1; sisa Wave 2 di §3 dirapikan; plan dihapus. Nomor rilis ditentukan saat itu menurut `git-workflow.md` §1.1: aturan lint baru di Langkah 2 dan pembaruan Bun 1.5.0 (proyek harus menambah `await` di test miliknya) ikut dinilai.

## Risiko

- **Menyentuh semua repository.** Perubahan Langkah 1 ada di base yang dipakai setiap modul; penjaganya test SQL yang harus tidak berubah.
- **Jalur lain ke data yang sama**: cache, query mentah, dan FK yang menunjuk baris milik orang lain tidak dijaga hook. Dua yang pertama ditulis di standar; yang ketiga diperiksa di checkpoint Langkah 1.
- **Penjaga di Langkah 3 bisa menghentikan aplikasi yang sebenarnya sehat**, misalnya karena hak akses database. Karena itu pesan dan panduannya bagian dari kriteria selesai.

## Pertanyaan terbuka

| Tanggal | Pertanyaan | Dijawab sebelum |
|---|---|---|
| – | Tidak ada | – |

## Log

| Tanggal | Langkah | Catatan |
|---|---|---|
| 2026-12-24 | – | Cakupan, urutan, dan rilis v4.0.0 lebih dulu disetujui user. Plan disusun; D107–D109 diusulkan |
| 2026-12-24 | – | v4.0.0 terbit dan Bun naik ke 1.5.0 (PR #35). D107–D109 disetujui, ketiganya (a). Berkas dan dokumen (Wave 4) disisipkan sebelum tenancy; Langkah 5 (simpan massal) menjadi syarat impor spreadsheet di sana |
| 2026-12-24 | 1 | `rowScope()`, `scopeValues()`, `parentScope()` di `ChildRepository`, `scopeUserId()` (`src/database/row-scope.ts`, menolak tanpa pengguna); `projects` dan kedua dependent-nya memakai satu fungsi `ownedProjects()`; migrasi `0012_project_owner.sql`; R98. Lingkup dipasang di `lockWhere`, jadi setiap penguncian di repository turunan ikut terjaga. Test SQL yang lama lulus tanpa diubah. Penyimpangan: pesan migrasi dikirim juga sebagai `WARNING`, karena `drizzle-kit migrate` menelan error |
| 2026-12-24 | 1 | Review terpisah, dua putaran: CHANGES REQUESTED (3 "should fix", 8 catatan), lalu APPROVED untuk isi `5e429b03`. Yang diperbaiki: kondisi hook dibungkus tanda kurung (`asOneCondition`), migrasi menyebut versi lama harus dihentikan dulu, cara modul lain memeriksa id, dan test constraint. Terbuka untuk user: proyek milik pengguna terhapus, penjelasan kepemilikan di kontrak API. Satu kalimat CHANGELOG menyusul di Langkah 2: `parentScope()` yang sudah ada kini menghasilkan SQL dengan tanda kurung tambahan |
| 2026-12-24 | 1 | Acceptance 1–4 (`dev`, empat sekaligus) dijalankan user pada `707302e`: tahap A–C lulus di keempat kombinasi, 4m09s; tahap D dilewati karena Docker tidak berjalan |
| 2026-12-24 | 1 | PR #37 di-merge (`2cfc44a`, `eba8f39`), CI hijau termasuk job `docker`. Diputuskan user: proyek milik pengguna yang sudah dihapus dibiarkan; kalimat kepemilikan ditambahkan ke kontrak API (dikerjakan di Langkah 2) |
| 2026-12-24 | 2 | D113–D115 disetujui. `decimal.util.ts`, `exactDecimal()`, `decimalField()`, `decimalString()`; larangan `numeric(` dan sejenisnya di file schema; `amount` + CHECK di `project_budgets` (migrasi `0013_budget_amount.sql`); R99; standar CHECK di `database.md` §3. Tambahan di luar daftar langkah: `AuditedRepository.diff` menyamakan ejaan desimal, supaya nilai yang dibuat service juga tidak tercatat sebagai perubahan palsu. Kontrak API: 0 BREAKING. Sembilan chaos test tertangkap |
| 2026-12-24 | 2 | Review terpisah, dua putaran: CHANGES REQUESTED (1 "should fix", 6 catatan), lalu APPROVED untuk isi `0fcc7a74`. Yang diperbaiki: total tanpa baris (`coalesce`), `min` yang salah tulis, nol di belakang skala, `NaN` di CHECK, dan test transformer. Ditunda ke Langkah 4: kalimat kontrak untuk `amount` yang tidak dikirim. Sesudahnya hanya satu kalimat di `http-contract.md` §2 yang disesuaikan, direview penulis. Acceptance 1–4 `--no-db` lulus pada isi yang di-review |
| 2026-12-24 | 2 | Acceptance 1–4 (`dev`, empat sekaligus) dijalankan user pada `81de87f`: tahap A–C lulus di keempat kombinasi, 3m47s; tahap D dilewati karena Docker tidak berjalan |
| 2026-12-24 | 2 | PR #38 di-merge (`3df74a8`, `85effd6`), CI hijau termasuk job `docker` |
| 2026-12-25 | 3 | Diputuskan user: `db:migrate` lewat script sendiri yang mencetak error-nya (`drizzle-kit migrate` hanya keluar dengan kode 1), dikerjakan di langkah ini; rilis antara setelah Langkah 3. Keputusan lain Langkah 3 diajukan |
| 2026-12-25 | 3 | D116–D119 disetujui. `src/database/migration-gaps.ts` dipakai server dan `db:migrate`; `scripts/migrate.ts` menggantikan `drizzle-kit migrate` dan menjalankan sinkron permission di script yang sama; test urutan jurnal; R100. Ditemukan: `bun run db:migrate --help` tetap menjalankan migrasi, karena `&&` hanya meneruskan argumen ke perintah kedua; tertutup oleh satu script. Teks `RAISE EXCEPTION` tetap disembunyikan (D86), jadi migrasi yang berhenti sengaja tetap mengirim `WARNING` |
| 2026-12-25 | 3 | Review terpisah, tiga putaran: CHANGES REQUESTED dua kali (4 "should fix", 8 catatan), lalu APPROVED untuk isi `28dce9bc`. Yang diperbaiki: saran di pesan penolakan (tidak lagi menyuruh membuat ulang migrasi yang mungkin sudah ada di `main`), jalan keluar bila jurnal tidak urut (`APPLIED_OUT_OF_ORDER`), test urutan yang melewatkan migrasi kedua dari satu branch, dan test database kosong yang kini memakai database sendiri. Acceptance 1–4 `--no-db` lulus sebelum perbaikan review (3m41s); tahap C dan D belum dijalankan |
| 2026-12-25 | 3 | Acceptance 1–4 (`dev`, empat sekaligus) dijalankan user pada `5dcf111`: tahap A–C lulus di keempat kombinasi, 3m36s; tahap D dilewati karena Docker tidak berjalan |
| 2026-12-25 | 3 | PR #39 di-merge (`142e120`, `87cabf1`), CI hijau termasuk job `docker`. Rilis antara: v5.0.0, karena proyek turunan harus menambah `await` di test dan mengganti kolom `numeric(` |
| 2026-12-25 | 3 | Panduan upgrade v5.0.0 dicoba pada dua proyek dari v4.0.0 (dengan gateway partner; tanpa gateway dan dengan modul contoh), masing-masing dengan modul scaffold, kolom desimal, dan test sendiri: tanpa konflik, semua gate dan `test:int` hijau, dan database berisi data lama terbawa. Dua petunjuk di changelog salah dan diperbaiki: mengganti seluruh migrasi dengan teks `0012` membuang `amount` tanpa ada gate yang tahu, dan `await expect(asyncFunction).toThrow()` ditolak lint |
| 2026-12-25 | 3 | Review terpisah seluruh rentang sejak v4.0.0 (119 file) untuk rilis v5.0.0: tidak ada temuan di kode; dua "should fix" di changelog (pembulatan diam-diam saat tipe kolom desimal diubah, dan file yang ikut berubah bila `drizzle.config.ts` diubah) diperbaiki, lalu APPROVED untuk isi `87867c0e`. Dua petunjuk kecil masuk backlog (`decisions.md` §3) |
| 2026-12-25 | 3 | Acceptance 1–4 (`dev`, empat sekaligus) dijalankan user pada commit rilis `25b9294`: tahap A–C lulus di keempat kombinasi, 112/112 langkah, 3m50s; tahap D dilewati karena Docker tidak berjalan |
| 2026-12-25 | 3 | PR #40 di-merge (`c120f33`, `7e4dc86`), CI `main` hijau; tag `v5.0.0` dan GitHub Release terbit |
| 2026-12-25 | 4 | D120 dan D121 disetujui setelah diukur di PostgreSQL lokal pada 200.000 baris: halaman ke-9.001 dengan `page` 81 ms (dengan index), cursor 0,04 ms, total 47 ms; bentuk `a < x OR (a = x AND id < y)` tetap membaca semua baris sebelumnya (39 ms), jadi dipakai perbandingan baris. Cursor menyimpan mikrodetik: format API (milidetik) melewatkan baris |
| 2026-12-25 | 4 | `findCursorList` di `BaseRepository` dan `AppendOnlyRepository`, `findCursorListForParent` di `DependentRepository`, di atas `src/database/cursor-list.ts`; contoh `project-comments` + migrasi `0014`. Gate hijau (1.784 test, 99,47%, `test:int` 106, `verify:scaffold`), 13 chaos test tertangkap, `openapi:update` dijalankan user: 0 BREAKING, 6 safe, 1 docs. `verify:scaffold` dan `setup` tanpa contoh (kombinasi 1 dan 3, `--no-db`) berjalan sebelum dua perbaikan kecil terakhir pada pemeriksa cursor. Review terpisah belum dimulai |
| 2026-12-25 | 4 | Review terpisah, dua putaran: CHANGES REQUESTED (2 "should fix", 6 catatan), lalu APPROVED untuk isi `b9a5fd95`. Yang diperbaiki: aturan bahwa kolom urut tidak boleh berubah nilainya (baris yang `updated_at`-nya berubah di antara dua halaman terlewat atau terulang), seluruh allowlist diperiksa di request pertama, `or` mentah di filter (daftarnya tidak pernah selesai), `bigint` mode `bigint`, dan query `page` yang diterima diam-diam. Dibiarkan: kunci urut kedua pada query buatan tangan diabaikan tanpa pesan; lewat `cursorQuerySchema` tidak bisa terjadi. Gate diulang pada isi itu: 1.788 test (99,47%), `test:int` 106, `verify:scaffold`, `docs:build`, acceptance kombinasi 1 dan 3 `--no-db`; lima chaos test tertangkap |
| 2026-12-25 | 4 | Acceptance 1–4 (`dev`, empat sekaligus) dijalankan user pada `ae3babe`: tahap A–C lulus di keempat kombinasi, 112/112 langkah, 3m47s; tahap D dilewati karena Docker tidak berjalan |
| 2026-12-25 | 4 | PR #41 di-merge (`639ae96`, `d65bdb0`), CI hijau termasuk job `docker` |
| 2026-12-25 | 2–4 | Checkpoint Langkah 2–4 (`eba8f39..d65bdb0`, isi `674f20ff`) oleh sesi baru: tidak ada blocker, D113–D121 sesuai kode, semua gate hijau. Diperbaiki atas izin user di `fix/cursor-checkpoint`: R85 kini `[review-only]` dan ditanyakan di `code-review.md` §4.1 (sebelumnya `updatedAt` tanpa index lolos semua gate), `updatedAt` ditolak sebagai urutan cursor, test restore komentar oleh pengguna lain, `db:migrate` di panduan upgrade. Masalah lama yang ikut diperbaiki: tanggal di luar tahun 0001–9999 menjadi 400 (sebelumnya 500, terbukti lewat HTTP). `NaN` di urutan cursor masuk `decisions.md` §3 |
| 2026-12-25 | 2–4 | Review terpisah perbaikan checkpoint, dua putaran: CHANGES REQUESTED (1 "should fix": panduan upgrade menjalankan migrasi sebelum disunting; 2 catatan, ikut diperbaiki), lalu APPROVED untuk isi `df131217`. Dibiarkan: satu kalimat changelog tentang pecahan detik yang bisa dibaca terlalu luas. Gate pada isi itu: 1.797 test (99,47%), `test:int` 107, `verify:scaffold`, `docs:build`; lima chaos test tertangkap |
| 2026-12-25 | 7 | Dipindahkan ke `decisions.md` §3 saat penutupan, karena sekarang hanya tercatat di log ini atau di vault: kunci urut kedua pada query cursor buatan tangan diabaikan tanpa pesan; dua catatan panduan v5.0.0 (definisi tabel `drizzle.__drizzle_migrations`, dan query pemeriksa pembulatan untuk kolom `real`) |
| 2026-12-25 | 2–4 | PR #42 di-merge (`344f781`), CI hijau termasuk job `docker` |
| 2026-12-25 | 5 | D122, D123, dan D124 disetujui user. `createMany`, `createManyForParent`, `appendMany` di atas `src/database/bulk-insert.ts`; `TransactionHost.runNested()` (savepoint); `retryUnique()` di `AuditedRepository`; `isUniqueViolation(error, index)`. Diukur di PostgreSQL lokal: 50.000 baris selesai dalam 1,3–1,5 detik untuk 500, 1.000, maupun 5.000 baris per perintah, sedangkan proses tertahan 9, 18, dan 68 ms, jadi dipakai 1.000. Ditemukan: dua savepoint bersamaan di satu transaksi menghilangkan data yang dilaporkan tersimpan, jadi ditolak dengan error; satu simpan massal yang gagal menulis 589 KB ke log, jadi teks SQL di log dipotong di 2.000 karakter. Tambahan atas izin user: aturan bahwa agen membuka PR setelah diizinkan |
| 2026-12-25 | 5 | Gate hijau pada isi `58407f94` (1.821 test, 99,47%; `test:int` 117; `verify:scaffold`; `docs:build`), 12 chaos test tertangkap. Review terpisah putaran 1: CHANGES REQUESTED. **Blocker, belum diperbaiki**: `Promise.all` berisi dua simpan massal atau `retryUnique` di satu transaksi ditolak, tetapi yang pertama tetap tersimpan walau transaksinya di-rollback, karena `INSERT`-nya baru terkirim sesudah `ROLLBACK` (`src/database/transaction-host.ts`, `runNested` dan `runScoped`). Hal yang sama terjadi bila pekerjaan lain di sebelahnya langsung gagal. Usul peninjau, sudah ia coba di clone: simpan promise savepoint yang terbuka per transaksi (`WeakMap`, bukan `WeakSet`), dan di `catch` `runScoped` tunggu promise itu sebelum error dilempar lagi; menunggu di penjaganya saja tidak cukup. Tambah test integrasi dengan `Promise.all` yang memeriksa isi tabel sesudahnya, untuk kedua pemicu. Dua catatan: `database.md` §4 (`db:migrate` kini menampilkan 2.000 karakter pertama dari perintah yang gagal), dan `database.md` §6 serta komentar `rowScope()` / `scopeValues()` yang hanya menyebut `create`, bukan `createMany`. Dugaan, belum diuji: `Promise.all` berisi `updateById` di satu transaksi punya celah lama yang serupa |
| 2026-12-25 | 5 | Blocker diperbaiki di `src/database/transaction-host.ts`: `runScoped` menunggu savepoint yang masih terbuka sebelum COMMIT maupun ROLLBACK, dan transaksi yang sedang berakhir menolak savepoint baru. Dua hal melebihi usul peninjau, keduanya dibuktikan test yang gagal lebih dulu: (1) pemanggil yang menangkap error `Promise.all` lalu commit menyimpan 1.000 dari 1.501 baris; (2) `retryUnique` membuka percobaan berikutnya sesudah ROLLBACK. Lima test integrasi dan empat unit test baru; kedua catatan review dikerjakan. Gate: `validate:full` (1.825 test, 99,47%), `test:int` 122, `build`, `docs:build`, `verify:scaffold`; 18 dari 19 mutasi tertangkap, yang lolos setara dengan kode aslinya (urutan membuang antrean milik transaksi yang sudah gagal). **Temuan lama, terbukti, di luar langkah ini, belum diperbaiki**: `Promise.all` berisi `updateById` di satu transaksi. Pekerjaan di sebelahnya gagal dan pemanggil tetap commit: baris berubah tanpa baris `record_changes` (40 dari 40). Langkah yang berisi jeda non-database sebelum `updateById`: perubahannya tersimpan walau transaksinya di-rollback. `updateById` langsung di sebelah pekerjaan yang gagal tidak meninggalkan data (180 percobaan), tetapi promise-nya tidak pernah selesai. Menunggu keputusan user |
| 2026-12-25 | 5 | Review terpisah putaran 2 pada isi `681a9ad2`: CHANGES REQUESTED, 0 blocker, 1 should fix, 3 catatan. Blocker putaran 1 tertutup (7.000 transaksi acak tanpa pelanggaran). **Should fix**: `transactions.md` §1.1, `database.md` §6, dan komentar `runNested` serta `retryUnique` menjanjikan bahwa kegagalan membatalkan semua tulisan `fn`, padahal tulisan biasa yang masih berjalan di dalam savepoint tetap tersimpan (`updateById` di sebelah kegagalan: 40 dari 40; `retryUnique` dengan tulisan kedua di sebelahnya: 40 event, seharusnya 20). Catatan: kalimat *Two lists at once* hanya benar bila error-nya tidak ditangkap; pekerjaan di savepoint butuh batas waktu sendiri; halaman depan plan usang (sudah diperbarui). **Celah tulisan biasa lebih serius dari baris sebelumnya**: tulisan terlambat dari transaksi yang di-rollback bisa masuk ke transaksi permintaan lain di koneksi yang sama; kalau tulisan itu gagal, permintaan lain ikut gagal (75 dari 1.000). Belum ada kode di `src` yang memakai pola ini. Prototipe di luar repo (transaksi menunggu semua pekerjaan yang bergabung, lalu menolak yang terlambat): kedua angka itu menjadi benar dan 0 dari 1.000. Menunggu keputusan user |
| 2026-12-25 | 5 | D125 disetujui user dan dikerjakan di langkah ini: `TransactionHost` mencatat semua pekerjaan yang bergabung (`run` dan `runNested`), menunggunya sebelum COMMIT, ROLLBACK, atau ROLLBACK TO SAVEPOINT, lalu menolak yang datang sesudahnya dengan `InternalServerError`. Temuan putaran 2 selesai: standar punya `transactions.md` §1.2, kalimat *Two lists at once* dan tulisan biasa di sebelah savepoint dibetulkan, dan pekerjaan tanpa batas waktu disebut. Yang tetap hanya aturan `[review-only]`: tulisan biasa di sebelah simpan massal yang gagal. Enam test integrasi dan dua unit test baru. Gate: `validate:full` (1.827 test, 99,47%), `test:int` 128, `build`, `docs:build`, `verify:scaffold`; 24 mutasi, semuanya tertangkap. Menunggu review putaran 3 |
| 2026-12-25 | 5 | Review terpisah putaran 3 pada isi `b9ec19e5`: CHANGES REQUESTED, 0 blocker, 1 should fix, 2 catatan; semua temuan putaran 2 tertutup. 29.000 transaksi acak tanpa pelanggaran, dan tidak ada kode di `src` yang dirugikan D125. **Should fix** (diulang dan terbukti; `344f781` sama): `create` dan `append` mengirim satu perintah tanpa bergabung, jadi tidak ditunggu. Pemanggil menangkap error `Promise.all` lalu kembali saat `INSERT` masih berjalan dan kemudian ditolak: COMMIT dijawab PostgreSQL dengan rollback, driver tidak melaporkannya, transaksi dilaporkan berhasil dengan 0 baris, dan `afterCommit` tetap jalan. Kalimat terakhir §1.2 karena itu tidak benar. Perbaikan yang dicoba peninjau di salinan, semua test hijau: `join(statement)` di `TransactionHost`, yaitu `partOf(active, statement())` bila ada transaksi dan `statement()` bila tidak, dipakai di `create`. **Catatan**: (1) transaksi tiruan yang dipakai dua `runInFakeTransaction` bersamaan kini ditolak dengan pesan yang menyesatkan; jangan tandai tiruan sebagai berakhir, sehingga baris `ended.delete(tx)` ikut hilang; (2) `insert(t).values({ x: await … })` membaca `tx` sebelum menunggu, jadi lolos dari penolakan; tidak ada di `src`, cukup setengah kalimat di §1.2. **Di luar perubahan, dari peninjau, belum diulang**: `postgres` 3.4.11 di Bun 1.5.0 melempar `TypeError` tak tertangkap bila koneksi mati saat query berjalan di transaksi, dan satu transaksi sesudahnya tidak pernah selesai; masukkan ke backlog di Langkah 7. Kode tidak diubah sesudah review ini |
| 2026-12-25 | 5 | User memilih (a) untuk temuan putaran 3. `TransactionHost.join()` dipakai di `create` dan `append`; transaksi tiruan (`runInFakeTransaction`) tidak lagi ditandai berakhir; `transactions.md` §1.2 menyebut batas yang tersisa (perintah tunggal lewat `txHost.tx`: semua baca, dan tulisan buatan modul), keduanya dibuktikan di PostgreSQL. **Berbeda dari rancangan**: insert tunggal `DependentRepository` tidak memakai `join()`, karena selalu berjalan di dalam `inTransaction()` yang sudah ditunggu; test yang sama membuktikannya. **Ditemukan saat mengerjakan, sudah diperbaiki**: query Drizzle yang langsung diberikan ke `run()` di dalam transaksi tersimpan dua kali bila pekerjaan di sebelahnya gagal dan pemanggil tetap commit, karena setiap `then` mengirim query lagi, dan sejak D125 ada dua yang menunggunya. Belum ada kode di `src` yang memakai bentuk itu. Tiga test integrasi dan tiga unit test baru, semuanya gagal pada kode sebelumnya. Menunggu review putaran 4 |
| 2026-12-25 | 5 | Gate hijau pada isi `46a32517`: `validate:full` (1.830 test, 99,47%), `test:int` 131, `build`, `docs:build`, `verify:scaffold`; 30 mutasi, semuanya tertangkap. Review terpisah putaran 4 pada isi yang sama: **APPROVED**, 0 blocker, 0 should fix, 2 catatan; 27.500 transaksi acak tanpa pelanggaran. **Catatan, dibiarkan terbuka**: (1) `create` di sebelah simpan massal yang gagal dilaporkan berhasil tetapi tidak tersimpan (diulang, 20 dari 20); `transactions.md` §1.1 menyebutnya `[review-only]`, tetapi *cannot be recognized* tidak lagi benar untuk `create` dan `append`, dan §1.2 tidak menyebut pengecualian ini. Usul: `join()` di sebelah savepoint ditolak dengan error yang sudah ada; (2) satu transaksi tiruan untuk dua panggilan bersamaan mencampur antrean `afterCommit`-nya, jadi kata *also at once* di komentarnya terlalu luas. **Di luar langkah ini, lebih serius dari catatan driver di putaran 3, sudah diulang**: `begin()` di `postgres` 3.4.11 menolak saat koneksi putus, tetapi pekerjaannya terus berjalan, dan perintah berikutnya beserta COMMIT atau ROLLBACK-nya masuk ke koneksi baru yang bisa sedang dipakai permintaan lain. Permintaan lain itu tersimpan separuh tetapi dilaporkan berhasil (10 dari 10, di `344f781` juga). D125 menambah satu jalan ke sana: transaksi yang sudah gagal dan masih menunggu saat koneksinya putus (10 dari 10; di `344f781` 0). Prototipe peninjau di `TransactionHost.run` menutup semua kasus yang dicoba; savepoint yang terbuka saat koneksi putus belum dicoba. Setelah review ini hanya plan yang berubah |
| 2026-12-26 | 5 | User memilih PR perbaikan sendiri sesudah Langkah 5 untuk koneksi yang putus di tengah transaksi, bersama dua catatan putaran 4. Commit, push, dan PR Langkah 5 diizinkan |
