# Bun Hono Drizzle Blueprint

Blueprint backend siap produksi berbasis **Bun**, **Hono**, **Drizzle ORM**, dan **PostgreSQL**, dengan fail-open Redis caching, structured logging (Pino), async Zod validation, declarative ACID transactions, dan multi-tier quality gates.

Arsitektur & alasannya (indeks aturan beserta penegaknya): [ARCHITECTURE.md](ARCHITECTURE.md) · cara bekerja & daftar standar: [CONTRIBUTING.md](CONTRIBUTING.md) · standar kode (satu sumber per topik, bahasa Inggris): [docs/standards/](docs/standards/).

---

## 1. Isi Boilerplate

- **Kontrak HTTP seragam** — controller me-return `ApiResponse`, envelope sukses/error, wire `snake_case` dua arah, pesan `id`/`en`.
- **Lapisan ketat** — `Routes → Controller → Service → Repository`, diverifikasi dependency-cruiser dan ESLint.
- **Data layer teraudit** — transaksi deklaratif, lima base repository (termasuk parent-child), setiap UPDATE/DELETE tercatat di `record_changes`.
- **Auth default-deny** — JWT + refresh token di cookie `HttpOnly` (rotasi, deteksi reuse).
- **RBAC berbasis permission** — setiap route menyebut permission-nya (R89), role dan izin tambahan per user diatur admin lewat API (`/roles`, `/permissions`, `/users/:id/roles`) — per item atau sekaligus dari layar checklist (`GET /permissions/options`, `GET /roles/options`, `PUT` seluruh set) — tanpa eskalasi hak; frontend membaca `GET /me/permissions`.
- **Kanal inbound** — webhook vendor fail-closed dan idempoten.
- **Gateway partner** — request server-to-server bertanda tangan HMAC (opsional: `bun run setup --no-partner` memangkasnya). <!-- partner -->
- **Berkas** — isi berkas di disk atau S3 lewat satu antarmuka, baris berkas milik pengunggahnya, ekspor dan impor Excel/CSV, PDF, pekerjaan berat di proses tersendiri (opsional: `bun run setup --no-files` memangkasnya). <!-- files -->
- **Platform** — konfigurasi Zod fail-fast, Redis fail-open, rate limit, health `UP`/`DEGRADED`/`DOWN`, OpenAPI + Scalar, waktu UTC (Temporal).
- **Quality gates** — tsc, ESLint, ls-lint, Prettier, depcruise, knip, coverage, test penjaga, integration test, Husky, CI.

---

## 2. Quick Start

### Prasyarat
- [Bun](https://bun.sh/) >= 1.5; versi persisnya di `packageManager` pada `package.json`. Dengan [mise](https://mise.jdx.dev/): `mise settings add idiomatic_version_file_enable_tools bun` sekali, lalu `mise install`
- PostgreSQL 16+ (wajib) dan Redis ≥ 2.6, disarankan 7 (direkomendasikan: tanpa Redis API tetap jalan, tetapi cache, rate limit, dan kunci login mati — [cache.md](docs/standards/cache.md) §6) — terpasang langsung di mesin **atau** lewat Docker Compose (opsional)

### Setup & Jalankan
```bash
# 1. Clone tag rilis terbaru & inisialisasi project (alasannya: docs/standards/project-setup.md §1)
#    daftar tag: halaman Releases, CHANGELOG.md, atau git ls-remote --tags <repo_url>
git clone --branch <tag> <repo_url> my-backend   # mis. --branch v1.0.0; tanpa --branch = main (belum dirilis)
cd my-backend
git switch -c main                               # clone dari tag = detached HEAD
bun install
bun run setup          # wizard: nama, judul, deskripsi, pertahankan contoh? → rencana → konfirmasi
# atau dengan flag:
bun run setup my-backend --title "My Backend API" --description "Deskripsi singkat" # --dry-run untuk preview
#    modul contoh orders (header + detail), projects (parent + beberapa modul
#    dependent), contoh webhook vendor (demo-pay + payment-notifications) dan contoh
#    outbound (jsonplaceholder + user-posts) dihapus & migrasi dibuat ulang dari awal;
#    tambahkan --keep-examples untuk mempertahankannya sebagai referensi
# atau via AI agent (Claude Code): /init-project my-backend
#    riwayat git baru (opsional): hapus .git → git init -b main → bun run prepare (wajib:
#    memasang hook Husky; setup memberi peringatan bila hook belum aktif)

# 2. Pastikan PostgreSQL & Redis berjalan, lalu sesuaikan DATABASE_URL / REDIS_* di .env.dev
#    (opsional, bila tidak memasang layanan secara langsung: docker compose --env-file .env.dev up -d)

# 3. Jalankan migrasi database, buat admin pertama & start dev server
bun run env dev db:migrate
bun run env dev seed:admin --email admin@example.com   # password ditanyakan (disamarkan, dua kali)
bun run start:dev
```

Setiap perintah lokal menyebut environment-nya: `bun run start:<dev|test|stg|demo|prod>` dan `bun run env <environment> <perintah>` memuat **hanya** `.env.<environment>`. File `.env` tidak dipakai (Bun memuatnya ke setiap proses dengan sendirinya). Di container / server, variabel disuntik platform dan perintahnya `bun run start` — [docs/deployment.md](docs/deployment.md).

Server berjalan secara default di `http://localhost:3000` (URL juga dicatat di log startup):

- Dokumentasi API (Scalar): `http://localhost:3000/api/docs` · JSON: `/api/docs/openapi.json`
- Portal dokumentasi web: `cd docs-site && bun install` sekali, lalu `bun run docs:dev` → `http://localhost:4321`
- Health: `http://localhost:3000/api/health` (`UP` / `DEGRADED` / `DOWN`)
- Login: `POST http://localhost:3000/api/v1/auth/login` dengan akun admin tadi; endpoint lain di `/api/v1/*` wajib `Authorization: Bearer <access_token>`. Panduan integrasi frontend: [docs/auth-guide.md](docs/auth-guide.md)
- Unggah, unduh, ekspor, dan impor berkas dari frontend: [docs/files-guide.md](docs/files-guide.md) <!-- files -->
- Partner (server-to-server): kredensial dibuat admin di `/api/v1/partner-credentials`, request ke `/api/v1/partner/*` ditandatangani HMAC — panduan: [docs/partner-integration-guide.md](docs/partner-integration-guide.md) <!-- partner -->

#### Alternatif: Full Containerized Development (Zero Host Install)
```bash
docker compose --env-file .env.dev -f docker-compose.dev.yml up --build
```
Aplikasi berjalan di dalam container dengan live hot-reload (`bun --watch`).

---

## 3. Langkah Berikutnya

| Ingin | Baca |
|---|---|
| Membuat modul / endpoint / webhook / adapter vendor | `bun run scaffold` tanpa argumen = wizard interaktif (atau `bun run scaffold:module`, `:webhook`, `:integration`, …), atau langsung dengan flag `bun run scaffold module <nama-jamak>` (`--dry-run` untuk melihat rencana) — [docs/standards/new-module.md](docs/standards/new-module.md); lewat AI agent: "scaffold module <nama>" |
| Kontrak setiap endpoint untuk integrator (request, response, kode error) | [docs/api/README.md](docs/api/README.md) (di-generate) |
| Mengubah kontrak API (route, DTO) | `bun run openapi:check` menampilkan perubahan (BREAKING / safe / docs) → review → `bun run openapi:update` — [docs/standards/openapi.md](docs/standards/openapi.md) §6 |
| Melihat semua perintah proyek (dikelompokkan, satu baris per perintah) | `bun run help`; satu perintah: `bun run help <perintah>` atau `bun run <perintah> --help` |
| Menjalankan quality gates (`bun run validate:full`) dan perintah lain | [docs/standards/quality-gates.md](docs/standards/quality-gates.md) |
| Memahami `bun run setup`: wizard, opsi, apa yang diganti dan dihapus | [docs/standards/project-setup.md](docs/standards/project-setup.md) |
| Melihat struktur direktori | [docs/standards/structure.md](docs/standards/structure.md) |
| Menguji jalur developer baru sebelum rilis (clone → setup → semua varian scaffold, wizard dijawab otomatis → HTTP) | `bun run acceptance` — [docs/standards/manual-acceptance.md](docs/standards/manual-acceptance.md) |
| Men-deploy ke server (image Docker, konfigurasi production, migrasi) | [docs/deployment.md](docs/deployment.md) |
| Memahami keputusan arsitektur | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Aturan untuk AI agent | [.agents/AGENTS.md](.agents/AGENTS.md) |
| Mengambil update boilerplate ke proyek turunan (remote `upstream`) | [docs/standards/git-workflow.md](docs/standards/git-workflow.md) §1.2; perubahan per versi: [CHANGELOG.md](CHANGELOG.md) |
| Keputusan desain & alasannya (`D13` di komentar), backlog | [docs/decisions.md](docs/decisions.md); rencana kerja yang sedang berjalan: [docs/plans/](docs/plans/) |
| Melaporkan celah keamanan (secara privat) | [SECURITY.md](SECURITY.md) |

Lisensi: [MIT](LICENSE).
