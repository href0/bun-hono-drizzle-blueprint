# Panduan Deploy

Untuk tim yang menjalankan aplikasi di server (DevOps / SRE / developer yang men-deploy). Jalur ini dibuktikan oleh job CI `docker` di setiap push: kedua image di-build, image tools memigrasi PostgreSQL sungguhan, lalu image production dijalankan dengan setelan production sampai status `healthy`.

## 1. Dua image dari satu `Dockerfile`

| Image | Perintah build | Isi | Dipakai untuk |
|---|---|---|---|
| **runner** (default) | `docker build -t <app>:<versi> .` | `src/`, `drizzle/`, dependency production saja; user non-root `bun` | API yang melayani trafik |
| **tools** | `docker build --target tools -t <app>-tools:<versi> .` | semua dependency, `scripts/`, `drizzle.config.ts` | job sekali jalan: migrasi, admin pertama, pembersihan token |

Bangun keduanya dari commit yang sama dan beri tag yang sama, supaya migrasi yang dijalankan selalu cocok dengan kode yang akan naik.

## 2. Konfigurasi production

Semua konfigurasi lewat environment variable. Daftar lengkap dan defaultnya ada di `.env.example`; aturan validasinya di [configuration.md](standards/configuration.md). Aplikasi **menolak start** dan menyebut nama setiap variabel yang salah (tanpa nilainya).

- Secret diberikan oleh orchestrator (secret store, `--env-file` di server). Image tidak pernah membawa file env: `.dockerignore` mengecualikannya.
- Wajib diisi:
  - `NODE_ENV=production`;
  - `DATABASE_URL`;
  - `REDIS_HOST` / `REDIS_PORT` (dan `REDIS_PASSWORD` bila ada);
  - `JWT_SECRET` (minimal 32 karakter, acak);
  - `PARTNER_SECRET_KEYS` + `PARTNER_SECRET_ACTIVE_KEY_ID`. Cara membuat kuncinya ada di komentar `.env.example`. Simpan kunci ini dengan aman: tanpanya, secret partner yang tersimpan tidak bisa dibaca. <!-- partner -->
- Periksa juga:
  - `CORS_ORIGINS`: origin frontend yang diizinkan. `*` ditolak di production.
  - `TRUST_PROXY_HOPS`: jumlah reverse proxy / load balancer di depan aplikasi (biasanya `1`). Dengan `0`, aplikasi memakai alamat socket, sehingga rate limit per IP menghitung semua klien sebagai satu IP proxy.
  - `AUTH_COOKIE_SAMESITE`: `None` hanya untuk frontend di site lain lewat HTTPS ([auth-guide.md](auth-guide.md)).
  - `API_DOCS_ENABLED`: di production defaultnya mati.
  - Secret webhook setiap vendor. Bila kosong, webhook vendor itu ditolak (401).

<!-- files:start -->
### Penyimpanan berkas

Bila `FILES_STORAGE` kosong, aplikasi tetap jalan, tetapi permintaan yang menyimpan atau membaca berkas dijawab 503. Pilih salah satu:

- **`FILES_STORAGE=s3`**: Amazon S3 atau layanan yang kompatibel. Buat bucket-nya lebih dulu dan biarkan privat, lalu isi `FILES_S3_*`. Kunci aksesnya cukup berhak membaca, menulis, menghapus, dan melihat daftar isi bucket itu. Wajib bila aplikasi berjalan di lebih dari satu server.
  **Pasang juga aturan lifecycle `AbortIncompleteMultipartUpload`** di bucket itu. Berkas di atas sekitar 5 MB dikirim per bagian; bila server mati di tengahnya, bagian yang sudah terkirim tertinggal, tidak terlihat di daftar isi bucket, tetap ditagih, dan tidak bisa dihapus `files:purge`. Contoh untuk Amazon S3 (perintah ini **mengganti** semua aturan lifecycle bucket itu, jadi gabungkan dengan yang sudah ada):

  ```bash
  aws s3api put-bucket-lifecycle-configuration --bucket <bucket> --lifecycle-configuration \
    '{"Rules":[{"ID":"abort-incomplete-uploads","Status":"Enabled","Filter":{"Prefix":""},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}'
  ```

  Layanan lain yang kompatibel punya pengaturan yang sama atau membersihkannya sendiri: periksa dokumentasinya.
- **`FILES_STORAGE=disk`**: folder di server, hanya untuk **satu** server. Isi `FILES_DISK_PATH` dengan path lengkap di volume, misalnya:

  ```bash
  docker run -d -v app-files:/data/files -e FILES_STORAGE=disk -e FILES_DISK_PATH=/data/files … <app>:<versi>
  ```

  Tanpa volume, berkas hilang bersama container-nya. Folder `/app` milik root dan server berjalan sebagai user `bun`, jadi folder lain di dalam image tidak bisa ditulis; `/data/files` sudah disiapkan untuknya. Untuk folder server yang di-mount langsung (bind mount), berikan kepemilikannya ke UID `1000`: `chown 1000:1000 <folder>`.
  Aplikasi tidak bisa mengetahui bahwa ada server kedua: di sana berkas yang disimpan server pertama dijawab tidak ditemukan.

Saat start, log menyebut `File storage is ready`, atau sebuah peringatan beserta alasannya. Pemeriksaan itu tidak bisa mengetahui volume yang lupa dipasang: `/data/files` di dalam image juga bisa ditulis.

**Cadangan**: cadangkan database lebih dulu, baru isi berkas. Isi berkas tidak pernah berubah, jadi urutan itu menjamin setiap berkas yang dipakai sebuah data ada di cadangan. Jangan menjalankan `files:purge` (§5) di antara keduanya: isi unggahan yang belum dipakai bisa hilang dari cadangan, walau database masih menyebutnya. Pindah dari `disk` ke `s3`: salin isinya dengan nama yang sama (`aws s3 sync <folder> s3://<bucket>`), lalu ganti pengaturannya.

**Memori untuk pekerjaan berat**: impor Excel dibaca, dan PDF dibuat, di proses terpisah ([files.md](standards/files.md) §11). Setiap proses boleh memakai sampai `FILES_JOB_MAX_MEMORY_MB` (bawaan 256 MB), `FILES_JOB_CONCURRENCY` sekaligus (bawaan 2), jadi sediakan sekitar 512 MB di atas kebutuhan server sendiri. Batas itu dibaca dari Linux setiap 25 ms dan lonjakan di antaranya bisa melewatinya: pasang juga batas memori container (`docker run --memory`, `resources.limits.memory`). Proses itu menjalankan `src/`, jadi jalankan server dari image, bukan hanya dari hasil `bun run build`.

<!-- files:end -->
## 3. Urutan deploy

1. **Build** kedua image (§1).
2. **Migrasi** sebelum versi baru naik:
   `docker run --rm --env-file <file-env-production> <app>-tools:<versi>`
   (perintah default image tools = `bun run db:migrate`: migrasi, lalu sinkron registry permission). Versi lama masih melayani trafik selama migrasi, jadi migrasi harus tetap cocok dengan kode lama: tambah kolom / tabel dulu, hapus yang lama di rilis berikutnya. Hal yang sama berlaku untuk permission: permission yang dihapus dari kode langsung diberi `retired_at` saat migrasi, jadi mengganti nama permission dilakukan dalam dua rilis (tambah yang baru, hapus yang lama di rilis berikutnya). Versi baru menolak start bila ada migrasi atau permission di kodenya yang belum ada di database, dan menyebut namanya. Database yang lebih baru dari kode diterima, jadi versi lama tetap bisa di-restart selama deploy.
   - Migrasi yang gagal: perintah ini berhenti dengan kode 1 dan menampilkan perintah SQL yang gagal. Tidak ada yang tersimpan, karena semuanya satu transaksi.
   - **User database aplikasi berbeda dari user yang menjalankan migrasi?** Aplikasi perlu membaca catatan migrasi; tanpa hak ini ia menolak start. Jalankan sekali sebagai user migrasi, setelah migrasi pertama:

     ```sql
     GRANT USAGE ON SCHEMA drizzle TO <user_aplikasi>;
     GRANT SELECT ON drizzle.__drizzle_migrations TO <user_aplikasi>;
     ```
3. **Admin pertama** (sekali, saat database masih kosong), interaktif:
   `docker run --rm -it --env-file <file-env-production> <app>-tools:<versi> bun run seed:admin --email <email>`
   Password ditanyakan di terminal, tidak pernah lewat argumen ([quality-gates.md](standards/quality-gates.md), tabel perintah).
4. **Jalankan** image runner (port `3000`, atau `PORT`). Saat start, aplikasi memeriksa PostgreSQL dan berhenti bila database tidak terjangkau atau belum dimigrasi (langkah 2). Redis direkomendasikan, bukan wajib: tanpa Redis aplikasi tetap jalan dalam mode *degraded*, tetapi cache, rate limit, dan kunci login tidak aktif ([cache.md](standards/cache.md) §6) — di production, jalankan Redis.
5. **Alihkan trafik** setelah readiness merespons 200 (§4), lalu hentikan versi lama dengan `SIGTERM`. Aplikasi menolak koneksi baru, memberi request yang sedang berjalan waktu untuk selesai, lalu menutup koneksi database dan Redis.

**Waktu tunggu saat berhenti.** `SHUTDOWN_TIMEOUT_SECONDS` (bawaan 5) adalah batas untuk request; menutup database paling lama 3 detik lagi. Jumlahnya harus lebih kecil dari waktu yang diberikan platform sebelum proses dimatikan paksa (`SIGKILL`); kalau tidak, sisa waktunya tidak pernah terpakai.

| Platform | Waktu bawaan | Cara mengubah |
|---|---|---|
| Docker | 10 detik | `docker stop --time <detik>`, atau `stop_grace_period` di compose |
| Kubernetes | 30 detik | `terminationGracePeriodSeconds` |

Jadi bila request boleh berjalan 30 detik: `SHUTDOWN_TIMEOUT_SECONDS=30` dan waktu platform minimal 35 detik. Request yang melewati batas diputus.

## 4. Health check

| Endpoint | Dipakai oleh | Arti |
|---|---|---|
| `<API_BASE_PATH>/health/liveness` | `HEALTHCHECK` image, liveness probe | proses hidup |
| `<API_BASE_PATH>/health/readiness` | load balancer, readiness probe | 503 hanya bila PostgreSQL tidak terjangkau |
| `<API_BASE_PATH>/health` | monitoring, manusia | selalu 200; `status` = `UP` / `DEGRADED` (Redis mati) / `DOWN` |

`HEALTHCHECK` di `Dockerfile` membaca `PORT` dan `API_BASE_PATH` dari env container saat berjalan (bawaan `3000` dan `/api`), jadi mengubah keduanya tidak perlu mengedit `Dockerfile`.

## 5. Job terjadwal

- **Pembersihan refresh token kedaluwarsa**, harian (cron, CronJob k8s, atau job CI terjadwal):
  `docker run --rm --env-file <file-env-production> <app>-tools:<versi> bun run auth:purge-tokens`
  (default: token yang kedaluwarsa lebih dari 7 hari; `--days <n>` untuk mengubahnya).
<!-- files:start -->
- **Pembersihan unggahan yang tidak dipakai**, harian, dengan image dan env yang sama: `bun run files:purge`
  (default: yang diunggah lebih dari 24 jam lalu dan tidak ditautkan ke data apa pun, termasuk unggahan yang terputus saat disimpan beserta potongannya di disk (di S3: aturan lifecycle, §2); `--hours <n>` untuk mengubahnya). Dengan `FILES_STORAGE=disk`, pasang volume yang sama (`-v app-files:/data/files`), karena perintah ini juga menghapus isinya. Tanpa volume itu perintahnya menolak jalan: folder yang tidak punya `.files-root` (ditulis server saat start) bukan folder server. Bila ada yang gagal dihapus, perintah berakhir dengan kode 1 dan run berikutnya mencoba lagi.
<!-- files:end -->

## 6. Log

Log ditulis ke stdout sebagai JSON satu baris per event (pino). Setiap baris membawa `app`, `env` dan, untuk request, `requestId`. Kumpulkan dengan log collector platform. Aturan isi log ada di [logging.md](standards/logging.md).

## 7. Mencoba stack lengkap di lokal

`docker compose --env-file .env.demo --profile full up -d` menjalankan PostgreSQL, Redis dan image runner dengan `.env.demo` (bukan kredensial production: file production tidak disimpan di laptop). Migrasi tetap dijalankan dulu (`bun run env demo db:migrate` dari host, atau image tools di network compose).

## 8. Server tanpa container

Di server yang menjalankan checkout langsung (tanpa Docker), file env berada di server itu dan setiap perintah menyebut environment-nya: `bun run env prod db:migrate`, lalu `bun run start:prod` (atau `start:stg` / `start:demo`). Launcher memuat hanya `.env.<environment>` dan menolak jalan bila ada `.env` / `.env.local` ([configuration.md](standards/configuration.md) §Environments). Container tetap memakai `bun run start` dengan variabel dari platform (§2).
