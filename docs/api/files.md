# Files (`files`)

> Di-generate dari kode oleh `bun run openapi:update` — jangan diedit manual (`bun run openapi:check` menolaknya).

[Kontrak API](README.md) › files

| Endpoint | Ringkasan |
|---|---|
| `POST /api/v1/files` | Upload a file |
| `GET /api/v1/files/content` | Open a link to a file |

## `POST /api/v1/files`

**Upload a file**

The body is the file itself, not a form: one file per request. The answer holds the `id` to attach it with; until a record uses it, only its uploader can. Images are stored anew without their metadata (place, camera), so `size_bytes` and `sha256` are of the stored file.

- Access token: `Authorization: Bearer <access_token>`
- Hanya: permission `files.create`

**Query**

| Nama | Tipe | Wajib | Aturan / keterangan |
|---|---|---|---|
| `file_name` | string | ya | panjang ≥ 1; panjang ≤ 255; pola `^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$` |

**Header**

| Nama | Tipe | Wajib | Aturan / keterangan |
|---|---|---|---|
| `Accept-Language` | string | tidak | Language of response messages: id \| en (q-values honoured; unsupported or missing = DEFAULT_LOCALE). |
| `X-Request-ID` | string | tidak | pola `^[A-Za-z0-9._:-]{1,128}$`; Correlation id, echoed back and written to every log line. Missing or not matching the pattern = a UUID v7 is generated. |

**Body** (isi berkas: `image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`)

The content of the file, at most `FILES_MAX_BYTES` (default 10 MB). Its type is read from the content; `Content-Type` and the ending of the name decide nothing. Of an animated PNG the first frame is kept; an animated WebP is refused.

**Contoh request**

```http
POST /api/v1/files?file_name=string
Authorization: Bearer <access_token>
Content-Type: image/jpeg

<isi berkas>
```

**201 — Stored**

Pesan: `Berkas berhasil diunggah` (en: `File uploaded successfully`)

```json
{
  "success": true,
  "status_code": 201,
  "message": "Berkas berhasil diunggah",
  "data": {
    "id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
    "original_name": "string",
    "content_type": "string",
    "size_bytes": 1,
    "sha256": "string",
    "created_at": "2026-01-01T00:00:00.000Z"
  }
}
```

**Error**

| Status | Code | Arti |
|---|---|---|
| 400 | `ERR_FILE_IMAGE_TOO_LARGE` | Ukuran gambar (lebar × tinggi) melebihi batas server |
| 400 | `ERR_FILE_TYPE_UNSUPPORTED` | Isi berkas bukan JPEG, PNG, WebP, PDF, atau XLSX yang bisa dibaca, apa pun nama dan Content-Type-nya |
| 400 | `ERR_FILE_UPLOAD_INCOMPLETE` | Koneksi terputus sebelum seluruh berkas diterima |
| 400 | `ERR_INVALID_INPUT` | Input tidak memenuhi skema (lihat `details`) |
| 400 | `ERR_NON_SNAKE_CASE_KEY` | Key body / query bukan snake_case (`field` = key seperti dikirim) |
| 401 | `ERR_AUTH_TOKEN_EXPIRED` | Access token kedaluwarsa: refresh lalu ulangi |
| 401 | `ERR_AUTH_TOKEN_INVALID` | Access token tidak valid |
| 401 | `ERR_UNAUTHORIZED` | Header `Authorization: Bearer` tidak ada |
| 403 | `ERR_PERMISSION_FORBIDDEN` | Pengguna tidak memiliki permission yang dibutuhkan endpoint ini |
| 413 | `ERR_PAYLOAD_TOO_LARGE` | Body melebihi `HTTP_BODY_LIMIT_BYTES`, atau batas route itu sendiri bila ada |
| 429 | `ERR_RATE_LIMITED` | Batas request terlampaui: tunggu `Retry-After` detik |
| 500 | `ERR_INTERNAL` | Error tak terduga di server (detail tidak pernah dikirim) |
| 503 | `ERR_FILE_IMAGES_BUSY` | Terlalu banyak gambar sedang diproses: tunggu `Retry-After` detik, lalu unggah lagi |
| 503 | `ERR_FILE_STORAGE_UNAVAILABLE` | Penyimpanan berkas belum diatur di server, atau sedang tidak bisa dipakai |

<details><summary>Contoh 400</summary>

```json
{
  "success": false,
  "status_code": 400,
  "message": "Ukuran gambar (lebar × tinggi) melebihi batas server",
  "error": {
    "type": "BAD_REQUEST",
    "code": "ERR_FILE_IMAGE_TOO_LARGE",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

<details><summary>Contoh 401</summary>

```json
{
  "success": false,
  "status_code": 401,
  "message": "Access token kedaluwarsa: refresh lalu ulangi",
  "error": {
    "type": "UNAUTHORIZED",
    "code": "ERR_AUTH_TOKEN_EXPIRED",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

<details><summary>Contoh 403</summary>

```json
{
  "success": false,
  "status_code": 403,
  "message": "Pengguna tidak memiliki permission yang dibutuhkan endpoint ini",
  "error": {
    "type": "FORBIDDEN",
    "code": "ERR_PERMISSION_FORBIDDEN",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

<details><summary>Contoh 413</summary>

```json
{
  "success": false,
  "status_code": 413,
  "message": "Body melebihi `HTTP_BODY_LIMIT_BYTES`, atau batas route itu sendiri bila ada",
  "error": {
    "type": "PAYLOAD_TOO_LARGE",
    "code": "ERR_PAYLOAD_TOO_LARGE",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

<details><summary>Contoh 429</summary>

```json
{
  "success": false,
  "status_code": 429,
  "message": "Batas request terlampaui: tunggu `Retry-After` detik",
  "error": {
    "type": "TOO_MANY_REQUESTS",
    "code": "ERR_RATE_LIMITED",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

<details><summary>Contoh 500</summary>

```json
{
  "success": false,
  "status_code": 500,
  "message": "Error tak terduga di server (detail tidak pernah dikirim)",
  "error": {
    "type": "INTERNAL_SERVER_ERROR",
    "code": "ERR_INTERNAL",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

<details><summary>Contoh 503</summary>

```json
{
  "success": false,
  "status_code": 503,
  "message": "Terlalu banyak gambar sedang diproses: tunggu `Retry-After` detik, lalu unggah lagi",
  "error": {
    "type": "SERVICE_UNAVAILABLE",
    "code": "ERR_FILE_IMAGES_BUSY",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

## `GET /api/v1/files/content`

**Open a link to a file**

Where the `url` of a link leads when the server keeps its files on its own disk; with S3 it leads to the storage. Never build this address: ask the record that uses the file for a link. The signature in it replaces the access token, for this one file and until the link expires.

- Publik (tanpa autentikasi)

**Query**

| Nama | Tipe | Wajib | Aturan / keterangan |
|---|---|---|---|
| `token` | string | ya | panjang ≤ 4096 |

**Header**

| Nama | Tipe | Wajib | Aturan / keterangan |
|---|---|---|---|
| `Accept-Language` | string | tidak | Language of response messages: id \| en (q-values honoured; unsupported or missing = DEFAULT_LOCALE). |
| `X-Request-ID` | string | tidak | pola `^[A-Za-z0-9._:-]{1,128}$`; Correlation id, echoed back and written to every log line. Missing or not matching the pattern = a UUID v7 is generated. |

**Contoh request**

```http
GET /api/v1/files/content?token=string
```

**200 — The file**

Isi berkas, bukan JSON: `image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`

```http
Content-Type: image/jpeg
Content-Disposition: attachment; filename="…"; filename*=UTF-8''…

<isi berkas>
```

**Error**

| Status | Code | Arti |
|---|---|---|
| 400 | `ERR_INVALID_INPUT` | Input tidak memenuhi skema (lihat `details`) |
| 400 | `ERR_NON_SNAKE_CASE_KEY` | Key body / query bukan snake_case (`field` = key seperti dikirim) |
| 403 | `ERR_FILE_LINK_INVALID` | Tautan berkas sudah kedaluwarsa, diubah, atau bukan buatan server ini: minta tautan baru |
| 429 | `ERR_RATE_LIMITED` | Batas request terlampaui: tunggu `Retry-After` detik |
| 500 | `ERR_INTERNAL` | Error tak terduga di server (detail tidak pernah dikirim) |
| 503 | `ERR_FILE_STORAGE_UNAVAILABLE` | Penyimpanan berkas belum diatur di server, atau sedang tidak bisa dipakai |

<details><summary>Contoh 400</summary>

```json
{
  "success": false,
  "status_code": 400,
  "message": "Input tidak memenuhi skema (lihat `details`)",
  "error": {
    "type": "VALIDATION_ERROR",
    "code": "ERR_INVALID_INPUT",
    "origin": "APP",
    "details": [
      {
        "field": "token",
        "message": "Required"
      }
    ]
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

<details><summary>Contoh 403</summary>

```json
{
  "success": false,
  "status_code": 403,
  "message": "Tautan berkas sudah kedaluwarsa, diubah, atau bukan buatan server ini: minta tautan baru",
  "error": {
    "type": "FORBIDDEN",
    "code": "ERR_FILE_LINK_INVALID",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

<details><summary>Contoh 429</summary>

```json
{
  "success": false,
  "status_code": 429,
  "message": "Batas request terlampaui: tunggu `Retry-After` detik",
  "error": {
    "type": "TOO_MANY_REQUESTS",
    "code": "ERR_RATE_LIMITED",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

<details><summary>Contoh 500</summary>

```json
{
  "success": false,
  "status_code": 500,
  "message": "Error tak terduga di server (detail tidak pernah dikirim)",
  "error": {
    "type": "INTERNAL_SERVER_ERROR",
    "code": "ERR_INTERNAL",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>

<details><summary>Contoh 503</summary>

```json
{
  "success": false,
  "status_code": 503,
  "message": "Penyimpanan berkas belum diatur di server, atau sedang tidak bisa dipakai",
  "error": {
    "type": "SERVICE_UNAVAILABLE",
    "code": "ERR_FILE_STORAGE_UNAVAILABLE",
    "origin": "APP"
  },
  "request_id": "0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

</details>
