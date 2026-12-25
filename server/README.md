# Shellport sync server

Server sync zero-knowledge untuk Shellport (docs/SYNC-PLAN.md › M12). Server hanya menyimpan
ciphertext dan hash; password akun, kunci data (AK), recovery key, dan isi host/key tidak pernah
dikirim ke server.

## Pengembangan

```bash
npm run test:ssh:up          # di root: termasuk Postgres test (127.0.0.1:5433)
npm run server:install       # di root (atau `npm ci` di folder ini)
npm run test:server          # di root — test memakai database baru per file
```

Menjalankan lokal: buat database lalu

```bash
cd server
DATABASE_URL=postgres://shellport:shellport-test@127.0.0.1:5433/shellport \
SERVER_SECRET=$(openssl rand -base64 48) npm run dev
```

Tanpa `SMTP_URL`, email (termasuk link verifikasi) hanya ditulis ke log.

## Produksi (satu VPS)

```bash
cd server
cp .env.example .env         # isi DOMAIN, PUBLIC_URL, SERVER_SECRET, POSTGRES_PASSWORD, SMTP_URL
docker compose up -d --build # server + Postgres + Caddy (TLS otomatis untuk DOMAIN)
```

- `SERVER_SECRET` jangan pernah diganti setelah dipakai (salt palsu prelogin berubah → email
  terdaftar bisa ditebak dengan membandingkan respons lama & baru).
- Migrasi database berjalan otomatis saat server start.
- Backup: cukup volume Postgres (`pgdata`). Isinya tetap terenkripsi end-to-end.

## API

| Endpoint                                              | Keterangan                                                                                      |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `POST /auth/prelogin`                                 | salt + KDF (email tak terdaftar → salt palsu yang konsisten)                                    |
| `POST /auth/register`                                 | selalu `202` (tidak membocorkan email terdaftar); kirim email verifikasi                        |
| `POST /auth/verify-email`, `GET /verify-email?token=` | verifikasi email (JSON / link dari email)                                                       |
| `POST /auth/resend-verification`                      | kirim ulang link                                                                                |
| `POST /auth/login`                                    | `authKey` + info perangkat (`deviceId` untuk login ulang, `replaceDeviceId` bila batas penuh)   |
| `POST /auth/refresh`                                  | rotasi token; refresh lama dipakai lagi → perangkat dicabut                                     |
| `POST /auth/logout`                                   | cabut perangkat ini                                                                             |
| `POST /auth/recover/start`, `/finish`                 | lupa password: bukti recovery key → password baru; semua sesi berakhir                          |
| `POST /auth/change-password`                          | perangkat lain harus masuk lagi                                                                 |
| `POST /auth/recovery-key`                             | ganti recovery key akun (butuh authKey saat ini)                                                |
| `GET/PATCH/DELETE /devices[/:id]`                     | daftar, ganti nama, cabut perangkat                                                             |
| `GET /sync/records?since=&limit=`                     | pull record terenkripsi (rev > since)                                                           |
| `POST /sync/records`                                  | push; `409` bila ada konflik baseRev (record lain tetap diterima), `rejected` untuk batas paket |
| `GET /me`, `GET /me/entitlements`, `DELETE /me`       | akun, paket & pemakaian, hapus akun                                                             |

Error: `{ "error": "<kode>", "message": "<aman ditampilkan>" }` — kode di `src/shared/account.ts`.
Token akses opak (hash di DB, 15 menit) sehingga pencabutan perangkat langsung berlaku.
