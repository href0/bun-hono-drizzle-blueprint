# Plan — `feature:enable` dan sinkronisasi template

| Atribut | Nilai |
|---|---|
| Status | IN PROGRESS — Langkah 1–5 ✅; tersisa penutupan plan |
| Tanggal | 2026-11-08 |
| Tujuan | Satu command `bun run feature:enable <feature>` yang mengembalikan fitur yang dipangkas `bun run setup` (pertama `partner`; `tenancy` / `webhook` / `integration` menyusul lewat plan masing-masing hanya dengan menambah entri registry). Sinkronisasi template (`template:upgrade`) **bukan** bagian plan ini: plan sendiri, backlog `decisions.md` §3 |

## Lanjut dari sini

**Posisi repo** (2026-12-22): branch `feat/feature-enable` (lokal saja, **belum di-push**, belum ada PR) di atas `main` = `origin/main` = `9f77f5c`: Langkah 1–5 beserta roadmap sudah di-commit. Tag terakhir `v2.1.0`.
**Sudah diputuskan — jangan tanya lagi**: D78 (direvisi: base dan theirs = dua replay `setup` pada pin), D79, D81, D82, D83 (`template:upgrade` plan terpisah, backlog `decisions.md` §3), D84 (registry `FEATURES`, `boilerplate.features` + `boilerplate.setup`) — semuanya sudah punya baris di `decisions.md` §1. Rilis v2.1.1 ditunda (`[Unreleased]` ikut rilis berikutnya). User mendelegasikan rekomendasi teknis ke agent ("gunakan rekomendasi kamu, yang penting tidak merusak yang sudah ada"); commit, push, PR tetap ditanyakan per kali.
**Berikutnya**: (1) penutupan plan (hapus plan, `decisions.md` dirapikan); (2) gelombang 0 di roadmap `decisions.md` §3, lalu PR dan rilis MINOR bersama `feature:enable`. Semua tindakan eksekusi ditanyakan dulu.

## Konteks untuk sesi baru

- **Kode inti**: `scripts/lib/feature-prune.ts` (registry `FEATURES`, `planFeature`, `recordedFeatures`; dulu `partner-prune.ts`), `scripts/lib/feature-enable.ts` (header file menjelaskan alurnya: `replayBoth` → `planFeatureEnable` → `runFeatureEnable`), `scripts/feature-enable.ts` (CLI tipis), `scripts/lib/env-secrets.ts` (dipakai `setup` dan `feature:enable`), `scripts/setup.ts` (`recordBoilerplateOrigin` menulis `features` + `setup`).
- **Bukti yang ada**: `scripts/lib/feature-enable.test.ts` → describe "feature:enable end to end on this repository" (clone HEAD, setup nyata 2x, bandingkan file per file). Uji manual yang dulu memberi 26 konflik dengan basis lama sekarang 0.
- **Langkah 4, yang perlu diketahui**: `scripts/lib/acceptance.ts` — `COMBOS` (3 kombinasi), `Combo.partner` dipakai di ±10 tempat dengan dua arti (flag setup vs gateway ada di akhir) → belah jadi dua field dan audit tiap pemakaian; `SETUP_OPTION_COVERAGE` (R91) tidak berubah karena `feature:enable` bukan opsi setup. `docs/standards/manual-acceptance.md` harus memuat persis langkah runner (R81, `test/docs-sync.test.ts`). Langkah baru kombinasi 4: `feature:enable partner --dry-run` (tidak menulis), `feature:enable partner` (0 konflik), `db:generate` + `openapi:update`, asersi hasil = proyek kombinasi 1 (selain `package.json`, `drizzle/`, `docs/api/`, CHANGELOG, `bun.lock`, file env lokal), lalu gate + stage C (partner ping, signed shipments). Proyek hasil clone di acceptance perlu `git commit` setelah setup karena command menolak working tree kotor.
- **Gate**: `bun run validate:full` (±1 menit, termasuk test ujung ke ujung ±11 detik); acceptance `bun run env dev acceptance --combo a` di background (±6–7 menit, menguji commit HEAD → commit dulu); `docs:build` untuk tautan. Stage D selalu dilewati di mesin ini (tanpa Docker).
- **Jebakan sesi ini**: (a) hook env memblokir perintah Bash yang teksnya menyebut nama file env (termasuk di heredoc dan string Python) → tulis skrip edit dengan Write lalu `bun <skrip>`, atau pakai Edit; (b) knip membaca argumen `spawnSync` yang ditulis di tempat sebagai impor/binary → bentuk daftar argumen di variabel terpisah dan path dengan `join`; (c) `.gitignore` `node_modules/` tidak mengabaikan symlink bernama `node_modules` → di clone uji tambahkan ke `.git/info/exclude`; (d) baris tabel plan memakai spasi tak seragam di kolom 🔍 → skrip pengganti teks harus mencocokkan persis (pakai regex); (e) auto-mode classifier sekali menolak `git commit` yang disatukan dengan `git add` + heredoc; commit berhasil saat `git add` dan `git commit -F <file>` dijalankan terpisah setelah user meminta; (f) git menganggap sunting bersebelahan sebagai konflik — itu yang diinginkan (D81), fixture test harus memberi jarak.

## Konteks (fakta yang sudah dicek)

- Pemangkasan partner: `scripts/lib/partner-prune.ts` — `PARTNER_ONLY` (22 path), `PARTNER_SCRIPTS`, marker `partner:start/end` (4 gaya: `//`, `#`, `<!-- -->`, penanda baris `<!-- partner -->`, pengganti `<!-- no-partner: … -->`), `planPartner()` dihitung di memori; `scripts/setup.ts` memakainya dan mencatat `package.json` → `boilerplate` `{version, commit, partner}`.
- Setelah setup, **marker dihapus** dari proyek (`planPartner` pada proyek yang sudah diinisialisasi mengembalikan plan kosong, `partner-prune.ts:216`). Jadi region yang hilang tidak bisa dipasang kembali di tempatnya dari file proyek sendiri — harus dari `upstream`.
- Hari ini mengaktifkan kembali dikerjakan manual: `docs/standards/project-setup.md` §4.3 (4 langkah). `git-workflow.md` §1.2 menjelaskan `upstream` dan bahwa `git merge upstream/main` sengaja konflik.
- Acceptance: `COMBOS` 1–3 di `scripts/lib/acceptance.ts:31`; `SETUP_OPTION_COVERAGE` (R91) memaksa kombinasi untuk opsi setup baru. `feature:enable` bukan opsi setup, tetapi backlog meminta kombinasi 4.
- Aturan terkait: R82 (marker seimbang, `lint:setup`), R90 (rujukan plan / ID `D…` tanpa baris), R91.

## Rancangan (usulan)

> Catatan: bagian ini rancangan awal sebelum uji nyata. Yang berlaku: D78 yang direvisi (dua replay `setup`, bukan basis dari marker) — lihat Log 2026-11-08 langkah 2 dan header `scripts/lib/feature-enable.ts`. `partner-prune.ts` kini `feature-prune.ts`.

**Sumber**: `git show <ref>:<path>` dari remote `upstream`, dengan `<ref>` = `boilerplate.commit`, fallback tag `v<boilerplate.version>`. Memakai commit yang di-pin (bukan `main` upstream) sehingga file yang dikembalikan cocok dengan basis proyek; menaikkan pin adalah tugas sinkronisasi template.

**Mengembalikan region di file bersama — merge tiga arah**: untuk tiap file ber-marker, `base` = file upstream dipangkas tanpa fitur, `theirs` = file upstream dengan fitur (marker dibuang), `ours` = file proyek; `git merge-file -p ours base theirs`. Perubahan proyek di sekitar region tetap utuh; bila bentrok, **tidak ada yang ditulis** (pola setup: rencana dulu, tulis kemudian) dan command mencetak daftar file + baris yang bentrok.

**File khusus fitur (`PARTNER_ONLY`) dan script `package.json`**: disalin dari `upstream`; menolak menimpa path yang sudah ada dan berbeda.

**Registry fitur**: `partner-prune.ts` diubah menjadi `FEATURES` (nama, nama marker, `only` paths, scripts, penanda). Perilaku `setup` tidak berubah; `tenancy` / `webhook` / `integration` nanti hanya menambah entri. Menambah entri tanpa marker / path yang cocok gagal di `lint:setup` seperti sekarang.

**Fitur berikutnya (D84)**: `webhook` / `integration` hanya menambah entri registry (path, region, script, kunci env, scaffold kind). `tenancy` menambah entri dengan hook `afterEnable` yang menulis migrasi backfill; hook dijalankan setelah file dan region, dan ikut batal bila rencana bentrok.

**Setelah menulis**: `package.json` → `boilerplate.features.partner = true`; cetak langkah berikutnya (`bun run db:generate`, `bun run openapi:update` oleh developer, `validate:full`). Perintah database tidak dijalankan command.

**Mode**: `--dry-run` (rencana saja), tolak bila working tree kotor, tolak bila fitur sudah aktif, tolak tanpa terminal hanya bila argumen kurang (semua jawaban lewat flag — `quality-gates.md` §2).

## Keputusan

ID memakai nomor berikutnya (`D78`…); barisnya masuk `decisions.md` §1 di akhir plan.

| ID | Keputusan | Opsi | Usulan | Alasan |
|---|---|---|---|---|
| D78 | **DISETUJUI, DIREVISI 2026-11-08** — Cara mengembalikan region di file bersama | (a) tiga arah `git merge-file` dengan base = upstream yang hanya dipangkas fiturnya · (a′) tiga arah dengan base dan theirs dari **replay setup** pada pin, flag sesuai `boilerplate.setup` · (b) salin file upstream utuh · (c) tetap manual | (a′) | (b) menimpa kode proyek; (c) adalah keadaan sekarang. (a) menjaga perubahan proyek dan jujur soal bentrok |
| D79 | **DISETUJUI** — Acuan versi sumber | (a) `boilerplate.commit` / tag yang di-pin · (b) tag terbaru upstream | (a) | File yang kembali sesuai dengan basis proyek; (b) membawa perubahan platform lain secara diam-diam — itu tugas `template:upgrade` |
| D80 | ~~Nama command sinkronisasi template~~ — pindah ke plan `template:upgrade` (usulan di sana: `template:upgrade`, pola `<area>:<action>`) | — | — | Keluar dari cakupan plan ini (D83) |
| D81 | **DISETUJUI** — Bentrok merge | (a) tulis penanda konflik di file · (b) tulis nol file, cetak daftar | (b) | Konsisten dengan setup (tidak setengah jadi); developer menyelesaikan bentrok dengan melihat daftar |
| D82 | **DISETUJUI** — Command menyiapkan env (`PARTNER_*` di `.env.dev`)? | (a) ya, memakai fungsi env setup · (b) hanya cetak petunjuk | (a) | Setup sudah mengisi kunci itu; tanpa kunci aplikasi menolak start. Hanya menambah kunci yang belum ada, tidak pernah membaca / mencetak nilai |
| D84 | **DISETUJUI user 2026-11-08** — Registry harus muat `webhook`, `integration`, `tenancy` tanpa refactor inti | (a) registry berisi `only`, `scripts`, `envKeys`, `scaffoldKinds`, marker per fitur, hook opsional `afterEnable`; `package.json` → `boilerplate.features: {partner: true, …}` (kunci lama `partner` tetap dibaca) · (b) khusus partner dulu, generalisasi nanti | (a) | `tenancy` bukan pemangkasan (kolom + policy + migrasi backfill) sehingga butuh hook; satu boolean tidak cukup untuk banyak fitur. Region fitur berbeda boleh berdampingan / bersarang, fitur yang sama tidak; merge tiga arah dihitung per fitur dengan keadaan fitur lain sesuai proyek |
| D83 | Cakupan plan — **DISETUJUI user 2026-11-08** | (a) satu plan · (b) `template:upgrade` plan sendiri | (b) | `template:upgrade` memindahkan banyak file platform (pin naik, perubahan proyek luas) dan akan menahan fitur yang sudah siap |

## Langkah

| # | Langkah | 🔍 | Status | Commit |
|---|---|---|---|---|
| 1 | Registry `FEATURES` (D84): ubah `partner-prune.ts` tanpa perubahan perilaku, format `boilerplate.features` |  | ✅ | `037b7b0` |
| 2 | Perencana `planFeatureEnable` (baca `upstream`, merge tiga arah, dry-run) | | ✅ | `b6c802b` |
| 3 | Command `bun run feature:enable <feature>` (tulis, guard, env, `package.json`, help) | 🔍 | ✅ | `85a6ed7` |
| 4 | Acceptance kombinasi 4, docs (`project-setup.md` §4.3, `git-workflow.md`, ARCHITECTURE §12 bila ada aturan baru), CHANGELOG | | ✅ | |
| 5 | Review penutupan (`README.md` → *Review checkpoints*) | 🔍 | ✅ | |

Legenda: ⬜ belum · 🔄 dikerjakan · 👀 menunggu review · ✅ selesai · ⏸ ditunda

### Langkah 1 — Registry `FEATURES`

**Langkah**: generalisasi `scripts/lib/partner-prune.ts` (nama berkas ikut, termasuk test) menjadi registry fitur berparameter nama marker; `scripts/setup.ts` dan `lint:setup` memakai registry itu. Tanpa perubahan perilaku, tanpa perubahan marker di berkas.

**Selesai bila**:
- [ ] Test lama `setup` / prune tetap hijau tanpa diubah asersinya; keluaran `setup --dry-run` identik sebelum dan sesudah (dibandingkan)
- [ ] Chaos: hapus satu marker `partner:end` → `lint:setup` gagal; kembalikan
- [ ] Test kontrak registry dengan fitur palsu `demo` (fixture): marker di file yang sama dengan `partner`, `envKeys`, `scaffoldKinds`, hook `afterEnable` — hijau tanpa mengubah kode inti; chaos: kode inti yang menyebut `partner` secara harfiah di luar entri registry → `lint:setup` gagal
- [ ] `package.json` lama (`boilerplate.partner`) tetap terbaca; setup baru menulis `boilerplate.features`
- [ ] Gate (`quality-gates.md` §4) hijau; `project-setup.md` §4.2 / §6 menyebut registry

### Langkah 2 — Perencana `planFeatureEnable`

**Langkah**: fungsi murni yang menerima pembaca berkas upstream (injeksi, bukan `git` langsung) dan menghitung: path yang disalin, hasil merge tiap file bersama, bentrok, script `package.json`. Pembaca nyata memakai `git show` dari `upstream`; test memakai pembaca palsu dan satu test dengan repo git sementara.

**Selesai bila**:
- [ ] Test: merge bersih (kode proyek di sekitar region tetap), bentrok → nol edit + daftar, path khusus fitur sudah ada & berbeda → ditolak, `upstream` / commit tidak ada → pesan yang menyebut cara memperbaiki
- [ ] Hasil rencana fitur `partner` pada `--no-partner` hasil setup sama dengan boilerplate pada `--keep partner` (setara byte, selain `package.json` `boilerplate` dan migrasi) — dibuktikan di test dengan fixture
- [ ] Gate hijau

**Revisi (uji nyata)**: (a) konflik di 26 file pada proyek hasil `setup --no-partner` karena setup juga menghapus contoh, mengganti identitas dan memformat ulang. (a′) menghasilkan base yang persis; satu replay ±3 detik. Setup merekam `boilerplate.setup` `{name, title, keepExamples}`; proyek lama memakai fallback (nama paket, judul turunan, ada tidaknya `src/modules/orders`). Tambahan Langkah 2: "Selesai bila" = nol konflik pada uji clone nyata. Tambahan Langkah 4: acceptance kombinasi 4 memuat `feature:enable --dry-run`, `feature:enable`, `db:generate` + `openapi:update`, **dan asersi hasilnya sama dengan proyek yang mempertahankan partner sejak awal**; `Combo.partner` dibelah menjadi flag setup dan keadaan akhir; `manual-acceptance.md` memuat langkah baru (R81).

### Langkah 3 — Command `feature:enable` 🔍

**Langkah**: `scripts/feature-enable.ts`, entri di `package.json` + `scripts/lib/commands.ts` (`bun run help`, `--help`), guard (tree bersih, fitur belum aktif, `--dry-run`), penulisan, `boilerplate.partner = true`, env sesuai D82, daftar langkah berikutnya.

**Selesai bila**:
- [ ] Test integrasi script pada proyek hasil `setup --no-partner` di direktori sementara: sebelum → tidak ada gateway; sesudah → semua path dan region ada
- [ ] Tanpa terminal tidak pernah bertanya (flag saja); `--help` tidak menjalankan apa pun
- [ ] Checkpoint 🔍: langkah 1–3 dibaca ulang terhadap kode, laporan, STOP

### Langkah 4 — Acceptance dan dokumen

**Langkah**: `COMBOS` kombinasi 4 (`setup --no-partner` → `feature:enable partner` → gate lulus dan gateway menjawab lewat HTTP), `project-setup.md` §4.3 diganti dengan command, `git-workflow.md` §1.2 merujuknya, `manual-acceptance.md`, CHANGELOG `[Unreleased]`, backlog `decisions.md` §3 (baris `feature:enable` dihapus; baris `template:upgrade` tetap).

**Selesai bila**:
- [ ] `bun run env dev acceptance --combo 4` lulus (±6 menit, di background)
- [ ] `docs:build` (tautan) dan `validate:full` hijau

### Langkah 5 — Review penutupan 🔍

Semua langkah dibaca ulang dengan daftar periksa `README.md` §*Review checkpoints* (7 poin; terutama poin 5: `setup` default, `--keep-examples`, `--no-partner`). Hasil: daftar temuan, STOP. Setelah itu keputusan D78–D83 ke `decisions.md` §1, item tertunda ke §3, file plan dihapus di commit terakhir.

## Risiko

- Merge tiga arah bergantung pada `upstream` yang masih punya commit pin (repo di-force-push / remote hilang): pesan galat harus menyebut tag `v<version>` sebagai cadangan, dan salinan tanpa git tidak punya sumber sama sekali — ditolak dengan petunjuk.
- Proyek yang sudah mengubah banyak sekitar region (mis. `src/app.ts`) akan bentrok; itu sebabnya D81 menulis nol file.
- Migrasi `partner_credentials` dibuat developer (`db:generate`); command tidak menyentuh database.

## Log

| Tanggal | Langkah | Catatan |
|---|---|---|
| 2026-11-08 | 1 | `partner-prune.ts` → `feature-prune.ts` (+ test): `FEATURES.partner`, `planFeature`, `pruneRegions(…, feature, keep)`, `withoutFeatureScripts`, `recordedFeatures` (membaca `boilerplate.features` dan boolean lama `partner`); `setup.ts` memakainya dan menulis `features: { partner }`. Marker berparameter nama fitur; region fitur berbeda boleh berdampingan / bersarang. Dokumen: ARCHITECTURE R82, `structure.md`, `project-setup.md` §1/§4/§6, skill `init-project`, D39 dan satu baris backlog. **Baris D78–D84 sudah ditambahkan ke `decisions.md` §1** (R90 mewajibkan baris untuk ID yang dikutip kode; D80 menjadi baris "perintah sinkronisasi punya plan sendiri"). Verifikasi: `setup --dry-run` dan `--dry-run --no-partner` identik byte demi byte dengan sebelum perubahan; `validate:full` hijau (1429 test, coverage 99,72 % / 98,39 %); `build`, `docs:build` hijau; chaos: hapus satu `// partner:end` di `src/app.ts` → `lint:setup` gagal ("markers are out of sync"), dipulihkan → hijau. **Penyimpangan**: (1) `scaffoldKinds` tidak dimasukkan ke registry — kind scaffold sudah terikat ke region marker dan script `scaffold:partner`, jadi tidak ada pembacanya; mudah ditambah bila Langkah 3 butuh. (2) Chaos "kode inti menyebut `partner` harfiah di luar entri registry → `lint:setup` gagal" **belum** dibuat: `lint:setup` hanya memindai `src/`, `test/`, `.env.example`, bukan `scripts/`; perlu aturan / test baru — usul di laporan. **Belum diverifikasi**: `test:int`, `verify:scaffold`, acceptance (belum ada setup nyata di clone baru). |
| 2026-11-08 | 1 | Tindak lanjut atas dua penyimpangan, mengikuti rekomendasi: (1) `scaffoldKinds` ditunda sampai Langkah 3 butuh. (2) Test penjaga dibuat di `feature-prune.test.ts` ("the pruning code is generic"): kode inti tidak boleh menyebut nama fitur di luar entri `FEATURES`; pembaca format lama kini memakai `FEATURES.partner.name`. Chaos: satu `const leak = 'partner'` ditambahkan → test gagal, dipulihkan → hijau. Enforcer R82 yang sama (`[test:feature-prune]`), kalimatnya ditambah. Verifikasi tambahan: `test:int` (66 test) dan `verify:scaffold` hijau. |
| 2026-11-08 | 2 | Ditulis: `feature-enable.ts` (`planFeatureEnable`, `resolveUpstreamRef`, `gitUpstream`, `gitMergeFile`) + 9 test (fixture, git sungguhan); `feature-prune.ts` mengekspor `isMarkable` dan `isFeatureOnly`. typecheck, lint, knip, 24 test hijau. **Temuan saat diuji pada proyek nyata** (clone repo → `setup --no-partner` → rencana): **26 file konflik** padahal proyek belum diubah manual. Sebabnya: basis D78 (file upstream yang hanya dipangkas dari fitur) berbeda dari yang ditinggalkan setup — setup juga menghapus contoh modul (baris contoh tepat di sebelah region partner di `src/app.ts`, `src/permissions.ts`, `src/config/index.ts`, …), mengganti identitas, memformat ulang dengan Prettier (impor multi-baris yang digabung), dan menimpa `CHANGELOG.md`. Git menganggap sunting bersebelahan sebagai konflik. Fixture saya tidak menangkapnya karena tidak memodelkan penghapusan contoh. Jadi D78 sebagaimana ditulis tidak cukup; opsi di laporan. |
| 2026-11-08 | 2 | Dikerjakan ulang dengan D78 yang direvisi. `feature-enable.ts`: `planFeatureEnable` membandingkan dua replay setup (`replayBoth` → `replaySetup` → `bun scripts/setup.ts` milik pin, `node_modules` proyek di-symlink), `replayArgs`, `setupRecordOf` (fallback untuk proyek lama), `resolveUpstreamRef`, `gitUpstream` (`git archive`), `gitMergeFile`. `setup.ts` merekam `boilerplate.setup` `{name, title, keepExamples}`. `feature-prune.ts` tidak berubah (ekspor sementara dibatalkan). Penyimpangan dari rancangan awal: perencana tidak lagi memakai marker atau `only` untuk memilih file, tetapi selisih dua replay (file yang hanya ada di replay dengan fitur = salinan; file yang berbeda = merge); `drizzle/`, `docs/api/`, `CHANGELOG.md`, `bun.lock`, `package.json` dan file env lokal dilewati. **Bukti**: (1) uji nyata awal pada proyek hasil `setup --no-partner` dengan basis lama → 26 file konflik; (2) basis replay, proyek nyata dengan rekaman lama (jalur fallback) → **0 konflik**, 35 file disalin, puluhan file bersama diubah; (3) test `a real replay of setup on this repository` menjalankan setup sungguhan 2x dan memastikan hasil restore sama dengan replay dengan fitur, 0 konflik. Fixture test sekarang memodelkan baris contoh di sebelah region (yang tidak ditangkap versi pertama). Verifikasi: `validate:full` hijau (1442 test, coverage 99,68 % / 98,36 %), `build`, `docs:build`; `setup --dry-run` (dengan dan tanpa `--no-partner`) identik dengan baseline kecuali satu kalimat ("version, commit, features, setup"). Catatan: knip membaca argumen spawn `scripts/setup.ts` sebagai impor, jadi path dibentuk dengan `join`. **Belum diverifikasi**: acceptance (menunggu commit), `verify:scaffold` (tidak tersentuh, belum dijalankan ulang). |
| 2026-11-08 | 2 | Di-commit `b6c802b`. Acceptance `--combo a` pada commit itu: kombinasi 1–3 lulus (stage D dilewati: Docker tidak berjalan di mesin ini). |
| 2026-11-08 | 3 | `scripts/feature-enable.ts` (CLI tipis: `<feature> [--dry-run]`, `--help`, nama tidak dikenal / argumen kurang / opsi salah → exit 1) dan `runFeatureEnable` di `lib/feature-enable.ts`: guard (fitur sudah aktif / bukan proyek → sebelum replay; working tree kotor atau bukan git → hanya tanpa `--dry-run`), replay, rencana, tulis, isi secret fitur di file env lokal (tidak pernah dicetak), hook `afterEnable`, langkah berikutnya. Fungsi pengisi secret `setup` dipindah apa adanya ke `lib/env-secrets.ts` dan dipakai keduanya (D82); keluaran `setup --dry-run` identik sebelum/sesudah. Terdaftar di `package.json`, `bun run help`, `quality-gates.md` §3, `structure.md`; `project-setup.md` §4.3 diganti dengan command (cara manual tetap untuk proyek dari rilis sebelum command ini). Test ujung ke ujung menggantikan test replay lama: clone repo → `setup --no-partner` sungguhan → commit → `feature:enable partner` → semua file (selain yang dihasilkan / lokal) sama dengan clone yang mempertahankan partner, scripts sama, `features.partner = true`, keyring terisi. Chaos: guard working tree dimatikan → test gagal, dipulihkan → hijau. Verifikasi: `validate:full` hijau (1452 test, coverage 99,67 % / 98,28 %), `build`, `docs:build`. Knip: argumen spawn yang tertulis di tempat dibaca sebagai impor / binary — daftar argumen dibentuk terpisah. |
| 2026-11-08 | 3 🔍 | **Checkpoint langkah 1–3** (daftar periksa README): (1) keputusan ↔ kode: D78 replay, D79 commit lalu tag, D81 nol tulis, D82 fungsi bersama, D84 registry + hook + `envKeys` dipakai — sesuai; D80/D83 di luar cakupan. (2) dokumen: tiga teks usang diperbaiki — D39 ("manual for now"), `project-setup.md` §1 ("a future `partner:enable`") dan koma yang hilang; baris backlog `feature:enable` di `decisions.md` §3 dan CHANGELOG `[Unreleased]` sengaja menunggu Langkah 4. Tidak ada aturan baru di ARCHITECTURE §12. (3) gate: `validate:full`, `build`, `docs:build` hijau; `test:int` dan `verify:scaffold` tidak dijalankan ulang (tidak ada perubahan `src/` atau scaffold); acceptance menunggu commit. (4) kontrak API: tidak berubah. (5) proyek turunan: `feature-enable.ts`, `env-secrets.ts` dan `FEATURES.partner` tetap ada setelah `--no-partner` (scripts tidak dipangkas), jadi command tersedia justru di proyek yang membutuhkannya. (6) keamanan: nilai secret tidak pernah dicetak (dites), folder replay (berisi file env acak) dihapus di `finally` dan pada kegagalan replay; replay menjalankan kode setup milik `upstream` proyek sendiri. (7) terbuka untuk Langkah 4: kombinasi 4 acceptance + `Combo.partner` dibelah, `manual-acceptance.md`, CHANGELOG, baris backlog. |
| 2026-11-08 | 3 | Di-commit `85a6ed7` (atas permintaan user). Acceptance `--combo a` pada commit itu: kombinasi 1–3 lulus, 0 langkah gagal (stage D dilewati: tanpa Docker); stage A/B ±6 detik lebih lama karena test ujung ke ujung ikut `validate:full`. Acceptance belum menjalankan `feature:enable` (itu kombinasi 4, Langkah 4). Sesi ditutup dengan handoff. |
| 2026-12-22 | 4 | Kombinasi 4 (`setup --no-partner` → commit → `feature:enable partner --dry-run` → `feature:enable partner` → `db:generate` + `openapi:update` → semua file sama dengan klon kedua yang setup-nya mempertahankan gateway). `Combo.partner` dibelah: `setupKeepsPartner` (flag setup) dan `partner` (keadaan akhir). `isSkipped` di `feature-enable.ts` diekspor untuk pembanding. Dokumen: `manual-acceptance.md`, `git-workflow.md` §1.2, CHANGELOG `[Unreleased]`; baris backlog `feature:enable` dihapus; roadmap 2026-12-22 masuk `decisions.md` §3. **Cacat Langkah 3 yang ditemukan**: test ujung ke ujung `feature:enable` ikut ke proyek turunan dan gagal setelah commit pertama proyek (HEAD bukan boilerplate lagi) — `validate:full` merah di setiap proyek baru; kini dilewati di proyek (`boilerplate` ada di `package.json`), pemutaran ulang setup dicakup unit test dengan setup palsu (tanpa itu gate coverage proyek merah: 85,93%), dan runner membuat commit pertama di semua kombinasi agar kelas masalah ini tertangkap. **Kesalahan kode uji baru, sudah diperbaiki**: pesan commit tanpa scope ditolak commitlint proyek; pembanding ikut menghitung `.husky/_` yang diabaikan git, lalu file yang sudah dihapus di kedua sisi; test baru memeriksa request partner yang dipangkas di proyek `--no-partner` (kini di region partner). Verifikasi: `validate`, `test:cov` (1458 test), `build`, `docs:build`; acceptance kombinasi 4, 1, 2, 3 lulus dalam satu run pada snapshot working tree akhir (belum di-commit); stage D dilewati (tanpa Docker). Acceptance tidak bisa dijalankan paralel: setiap run membersihkan sisa run lain. `test:int` (database sekali pakai, lewat `env dev`) dan `verify:scaffold` hijau di boilerplate. |
| 2026-12-22 | 5 🔍 | **Temuan review penutupan** (diuji di proyek scratch, kode belum diubah). **T1 (berat)**: satu modul hasil `bun run scaffold module` sudah membuat `feature:enable partner` menolak — konflik di `src/app.ts` dan `src/permissions.ts`, karena scaffold dan gateway sama-sama menambah baris tepat di atas penanda `// scaffold:…`. Test dan kombinasi 4 tidak menangkapnya karena selalu memakai proyek tanpa modul. Prototipe (kedua sisi hanya menambah, tepat di atas penanda scaffold → simpan keduanya) lulus di dua proyek: tsc, eslint, 1109 dan 1090 test. **T2 (sedang)**: README yang ditulis ulang, atau `docs-site/` yang dihapus, juga memblokir seluruh command (D81), tanpa jalan keluar selain memulihkan file itu. **T3 (catatan)**: `feature:enable` hanya menambah `scripts` ke `package.json`; fitur mendatang yang membawa dependency butuh tambahan. Poin lain daftar periksa: tidak ada istilah usang; kontrak API tidak berubah; shallow clone tanpa identitas git (seperti CI) lulus. |
| 2026-12-22 | 5 | Disetujui user: T1 dan T2 dikerjakan, T3 ke backlog (`decisions.md` §3). T1: `gitMergeFile` menyimpan kedua tambahan bila konflik hanya berupa tambahan tepat di atas penanda `// scaffold:`; konflik lain tetap menolak. T2: bentrok pada `*.md` dan `docs-site/` masuk daftar `manual` (file dibiarkan, dicetak), kode tetap ketat; D81 diperbarui. Uji ujung ke ujung dan kombinasi 4 kini membuat modul `parcels` sebelum gateway diaktifkan. Bukti: empat proyek uji (tiga modul; modul + webhook + integrasi; README ditulis ulang; `docs-site/` dihapus) berhasil diaktifkan, tsc bersih; tiga kegagalan test di proyek tanpa `docs-site/` berasal dari penghapusan itu sendiri. Chaos: penyelesaian konflik scaffold dimatikan → unit test dan uji ujung ke ujung gagal. `validate`, `test:cov` (1461 test), `build`, `docs:build` hijau; acceptance `--combo a` pada `2d02d3d` (sebelum perbaikan) lulus. Acceptance versi perbaikan (snapshot working tree): kombinasi 4, 1, 2, 3 lulus, stage D dilewati (tanpa Docker). |
| 2026-11-08 | — | Plan disusun di branch `feat/feature-enable`; belum ada kode. Keputusan D78–D84 disetujui user (D80 dipindah ke plan `template:upgrade`). |
