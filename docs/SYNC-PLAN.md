# Rencana fase 3: auto-update, akun, sync E2E, dan paket berbayar

Dec 25, 2026 · @Arif Subarkah

Dokumen ini melanjutkan `docs/PLAN.md`. Milestone M9–M14 di sini dikerjakan dengan aturan yang sama:
satu milestone per sesi, sesuai urutan, selesai jika semua AC terpenuhi dan
`npm run typecheck && npm run lint && npm test` hijau.

## Ringkasan

- **Model bisnis freemium.** Semua fitur lokal gratis tanpa batas. Yang berbayar adalah **sync antar
  perangkat** lewat akun Shellport. Akun baru mendapat masa trial.
- **Paket bisa diatur tanpa rilis app baru.** Batas per paket (maks. perangkat, host, key, snippet,
  tunnel, lama trial) disimpan di server dan dibaca app sebagai *entitlement*.
- **Zero-knowledge.** Server hanya menyimpan ciphertext. Password akun, kunci data, dan isi host/key
  tidak pernah bisa dibaca server, admin, atau orang yang mencuri database server.
- **Ada recovery key.** Dengan zero-knowledge, lupa password = data hilang. Karena itu setiap vault
  (lokal maupun akun) punya recovery key yang dicetak/disimpan pengguna saat setup.

## Lingkup

| Masuk fase 3 | Ditunda |
| --- | --- |
| Auto-update (Windows, Linux AppImage; macOS menyusul code signing) | Delta update, kanal beta |
| Vault v2: key wrapping, recovery key, ganti master password | Biometrik (Touch ID / Windows Hello) |
| Akun (email + password), verifikasi email, recovery | Login SSO/Google, 2FA TOTP (fase berikutnya, desain disiapkan) |
| Sync E2E per record: hosts, grup, key, known hosts, tunnel, snippet | Sync settings tampilan, sync riwayat sesi |
| Manajemen perangkat (daftar, cabut akses) | Team vault / sharing |
| Paket, trial, batas, pembayaran, halaman admin sederhana | Mobile app, aplikasi web |

## M9 — Auto-update

**Pendekatan:** `electron-updater` dengan provider GitHub Releases (repo `Subarkah7/shellport` public,
jadi feed bisa dibaca tanpa token). Workflow rilis yang ada sudah membuat draft release; tambahkan
`publish: github` di `electron-builder.yml` agar `latest*.yml` ikut terunggah, lalu release
di-*publish* manual setelah dicek.

| Platform | Perilaku |
| --- | --- |
| Windows (NSIS) | Unduh di latar belakang → banner "Restart untuk memperbarui". Tanpa code signing tetap jalan, tapi SmartScreen memberi peringatan saat instalasi. |
| Linux AppImage | Sama seperti Windows. |
| Linux deb | Tidak bisa self-update; tampilkan notifikasi + link unduhan. |
| macOS | Squirrel.Mac **mewajibkan app yang di-sign**. Sebelum ada Apple Developer ID: hanya notifikasi + tombol buka halaman release. Setelah ada: aktifkan update penuh + notarization di CI. |

- Pengecekan saat start (tertunda 10 detik) dan tiap 6 jam; bisa dimatikan di Settings.
- Update tidak pernah memaksa restart saat ada sesi SSH/transfer aktif — tampilkan peringatan dulu.
- Logika keputusan (bandingkan versi, cek platform, cek sesi aktif) dipisah sebagai fungsi murni
  agar teruji tanpa jaringan. Env `SHELLPORT_UPDATE_FEED=<url>` mengganti feed untuk test.

**AC M9:**
- [ ] Di Windows dan Linux AppImage, versi lama mendeteksi rilis baru, mengunduh, dan memasang setelah restart.
  *(Kode & feed siap; perlu uji manual dengan dua rilis yang di-publish, mis. v0.2.0 → v0.2.1.)*
- [x] Di macOS unsigned dan deb, muncul notifikasi dengan link ke halaman release.
- [x] Restart untuk update meminta konfirmasi bila ada sesi/transfer/tunnel aktif.
- [x] Settings › Tentang menampilkan versi, status pengecekan terakhir, dan tombol "Cek pembaruan".
- [x] Unit test untuk logika keputusan update.

## M10 — Vault v2: key wrapping dan recovery key

Masalah vault v1: kunci data = Argon2id(master password). Ganti password berarti mengenkripsi ulang
semua data, dan lupa password tidak bisa dipulihkan. Vault v2 memisahkan **kunci data** dari password:

```text
DEK (Data Encryption Key) = 32 byte acak        ← mengenkripsi semua kolom *_enc (tidak berubah)
KEK_pw  = Argon2id(master password, salt)       ← membungkus DEK
KEK_rec = HKDF(recovery key)                    ← membungkus DEK (cadangan)
vault_meta: dek_wrapped_pw, dek_wrapped_rec, salt, argon2 params, version = 2
```

- **Recovery key:** 128 bit acak + 32 bit checksum, ditampilkan sebagai 8 grup × 4 karakter Base32
  Crockford (mis. `7KQ2-…`); checksum membedakan salah ketik dari key yang salah, dengan tombol simpan file / cetak. Pengguna wajib mengetik ulang 1 grup untuk
  konfirmasi sebelum lanjut. Recovery key tidak disimpan di mana pun dalam bentuk plaintext.
- **Unlock dengan recovery key** → wajib membuat master password baru (DEK dibungkus ulang).
- **Ganti master password:** hanya membungkus ulang DEK; data tidak disentuh.
- **Buat recovery key baru:** membuat `dek_wrapped_rec` baru, yang lama otomatis tidak berlaku.
- **Migrasi v1 → v2:** saat unlock pertama setelah update, kunci v1 yang sudah diturunkan dipakai
  sebagai DEK (tanpa enkripsi ulang data), lalu app meminta pengguna membuat recovery key.
  Migrasi satu transaksi; gagal = tetap v1.
- Vault yang belum punya recovery key menampilkan banner pengingat di Settings.

**AC M10:**
- [x] Setup vault baru menghasilkan recovery key dan wajib dikonfirmasi.
- [x] Unlock dengan recovery key berhasil dan memaksa membuat master password baru.
- [x] Ganti master password tidak mengubah ciphertext kolom `*_enc` (diuji).
- [x] Vault v1 bermigrasi ke v2 tanpa kehilangan data (test dengan baris `vault_meta` v1).
- [x] Export vault dan kode lain tetap memakai `vault.encrypt()/decrypt()` tanpa perubahan API.

## Kriptografi akun (M12–M13)

Mengikuti pola Bitwarden yang sudah teruji, dengan salt acak (bukan email) agar email bisa diganti.

```text
Daftar (semua di client):
  salt          = 16 byte acak
  masterKey     = Argon2id(password akun, salt, params)
  authKey       = HKDF(masterKey, "shellport-auth")    → dikirim ke server sebagai bukti login
  wrapKey       = HKDF(masterKey, "shellport-wrap")    → tidak pernah keluar dari perangkat
  AK            = 32 byte acak (Account Key = DEK untuk data yang di-sync)
  recoveryKey   = 128 bit acak (ditampilkan ke pengguna)
  kirim ke server: email, salt, params, authKey, wrap(wrapKey, AK), wrap(HKDF(recoveryKey), AK),
                   recoveryAuth = HKDF(recoveryKey, "shellport-recovery-auth")

Server menyimpan: Argon2id(authKey) dan Argon2id(recoveryAuth) — tidak pernah authKey mentah.
```

- **Login di perangkat baru:** `POST /auth/prelogin {email}` → salt + params (email tak terdaftar
  mendapat salt palsu yang deterministik agar tidak bisa dipakai menebak email terdaftar) → client
  menurunkan authKey → login → terima AK terbungkus → buka dengan wrapKey.
- **Satu password.** Perangkat yang tertaut ke akun memakai password akun sebagai master password
  lokal, dan **DEK lokal = AK**. Unlock offline tetap bisa (salt, params, dan AK terbungkus disimpan
  di `vault_meta`).
- **Menautkan vault lokal yang sudah ada:** semua kolom `*_enc` dienkripsi ulang dari DEK lama ke AK
  dalam satu transaksi, lalu data lokal digabung dengan data akun (aturan merge di bawah).
- **Lupa password akun:** masukkan recovery key → client membuka AK → set password baru → server
  menerima `recoveryAuth` sebagai bukti. Tanpa password maupun recovery key, data akun **tidak bisa
  dipulihkan oleh siapa pun**; pengguna hanya bisa menghapus akun dan mulai lagi.
- **Ganti password akun:** bungkus ulang AK; perangkat lain diminta login ulang.
- Token: access token 15 menit + refresh token per perangkat (rotasi, disimpan dengan Electron
  `safeStorage`). Semua kunci tetap hanya di main process.

## Mesin sync (M11)

**Unit sync = record per entitas.** Setiap host/grup/key/known host/tunnel/snippet menjadi satu
record terenkripsi:

```text
SyncRecord {
  id:        UUID entitas (sama di semua perangkat; sudah dijamin sejak fitur export)
  type:      'host' | 'group' | 'key' | 'knownHost' | 'forward' | 'snippet'   (plaintext, lihat catatan)
  rev:       nomor urut dari server (monoton per akun)
  deleted:   boolean (tombstone)
  updatedAt: epoch ms dari client
  blob:      AES-256-GCM(AK, JSON entitas termasuk rahasianya), AAD = id + type
}
```

- **Catatan metadata:** `type` sengaja plaintext supaya server bisa menghitung batas paket
  (mis. maks. host). Server tahu *berapa* host yang dimiliki pengguna, tapi tidak tahu isinya.
- **Known hosts:** id lokalnya acak per perangkat, jadi id record sync dibuat deterministik dengan
  `HMAC(AK, hostname:port:keyType)` — perangkat berbeda menghasilkan id sama tanpa membocorkan hostname.
- **Key lokal saja:** key bisa ditandai "jangan sync" (`sync_enabled = false`). Host yang memakainya
  tetap ter-sync; di perangkat lain host tampil dengan keterangan "key tidak tersedia di perangkat ini".
- Settings tidak di-sync (bersifat per perangkat).

**Perubahan DB lokal:**
- Kolom `updated_at` (epoch ms) untuk semua tabel yang di-sync.
- Tabel `sync_changes` (entity type, key, op, changed_at): diisi oleh **trigger SQLite** dalam
  transaksi yang sama dengan perubahan data — semua jalur tulis (repo, import, export/import vault,
  verifikasi host key) otomatis tercatat. Hapus = tombstone di sini, bukan hilang tanpa jejak.
- Tabel `sync_records` (rev server terakhir per record → baseRev), `sync_state` (cursor),
  `sync_conflicts` (versi kalah, terenkripsi kunci vault lokal, 30 hari), `sync_applying`.
- Saat engine menerapkan record dari server, record itu tidak dicatat ulang, tetapi efek turunannya
  (forward ikut terhapus bersama host, referensi dikosongkan karena key/grup dihapus) **dicatat dan
  dikirim** agar isi server selalu sama dengan isi perangkat (ditemukan lewat uji konvergensi acak).
- Referensi host ke entitas yang belum pernah tiba (mis. key "lokal saja" di perangkat lain)
  disimpan di `hosts.pending_refs` dan disambungkan otomatis saat entitasnya tiba; referensi ke
  entitas yang sudah dihapus (tombstone) dikosongkan.
- Mesin sync (serialize → encrypt → push/pull → merge) ditulis tanpa Electron di `src/main/sync/`,
  diuji terhadap server palsu in-memory.

**Protokol:**
1. **Pull:** `GET /sync/records?since=<rev>` → record dengan rev > cursor (berhalaman).
2. **Merge** tiap record ke DB lokal, lalu majukan cursor.
3. **Push:** `POST /sync/records` berisi perubahan lokal, masing-masing membawa `baseRev`.
   Server menolak record yang `rev`-nya sudah berubah (`409 conflict`) → client pull lagi, merge, ulangi.
4. Pemicu: saat app start/unlock, 2 detik setelah perubahan lokal (debounce), saat jendela fokus,
   dan tiap 60 detik. (Realtime via SSE/WebSocket bisa ditambahkan nanti tanpa mengubah format.)

**Aturan merge (konflik):**

| Kasus | Aturan |
| --- | --- |
| Record sama diubah di dua perangkat | `updatedAt` terbaru menang per record; versi yang kalah disimpan di "Riwayat konflik" 30 hari agar bisa dipulihkan |
| Hapus vs ubah | Ubah yang lebih baru dari tombstone menang (record hidup lagi); selain itu hapus menang |
| Known host fingerprint berbeda | **Tidak pernah ditimpa otomatis** (sama seperti import); tampil sebagai peringatan |
| Host/key duplikat (alamat atau fingerprint sama, id beda) | Bila entitas lokal **belum pernah di-sync**: digabung ke id dari server, referensi diarahkan ulang. Entitas yang sudah di-sync dianggap berbeda (id = identitas) |
| Seri waktu (`updatedAt` sama) | Tombstone menang; selain itu isi kanonik terbesar menang (hasil sama di semua perangkat) |
| Referensi ke record yang belum tiba (mis. host → key) | Ditunda sampai record tujuan tiba; foreign key dicek setelah satu batch pull selesai |

**AC M11:**
- [x] Semua tabel yang di-sync punya `updated_at` dan setiap perubahan tercatat di `sync_changes` (diuji per repository).
- [x] Dua "perangkat" simulasi (dua DB in-memory + server palsu) konvergen setelah perubahan, hapus, dan konflik acak (property test; 3 perangkat, 25 seed default, diuji 400 seed).
- [x] Known host dengan fingerprint berbeda tidak pernah tertimpa lewat sync.
- [x] Blob yang diubah satu byte ditolak (GCM) dan tidak merusak DB lokal.
- [x] Tidak ada nilai rahasia di log maupun di field plaintext record (diuji).

## M12 — Server sync

- **Lokasi:** folder `server/` di repo yang sama (paket npm terpisah) agar skema Zod di
  `src/shared/sync.ts` dipakai bersama client dan server.
- **Stack:** Node + Fastify + PostgreSQL + Drizzle, dikemas sebagai image Docker dengan
  `docker-compose` (app + Postgres + Caddy untuk TLS). Bisa jalan di satu VPS.
- **Tabel:** `users`, `email_verifications`, `devices`, `refresh_tokens`, `records`
  (user_id, id, type, rev, deleted, updated_at, blob), `plans`, `subscriptions`, `audit_log`.
- **Endpoint:** `/auth/{prelogin,register,verify-email,login,refresh,logout,recover,change-password}`,
  `/devices` (list, rename, revoke), `/sync/records` (GET/POST), `/me/entitlements`,
  `/billing/{checkout,webhook}`, `/admin/*`.
- **Cabut perangkat:** refresh token perangkat itu dimatikan; pada sync berikutnya perangkat
  menerima `device_revoked`, keluar dari akun, dan menghapus salinan data akun dari DB lokal.
  Catatan jujur: data yang sudah ada di perangkat offline tidak bisa dihapus dari jarak jauh
  sampai perangkat itu online lagi.
- Rate limit untuk login/prelogin/recover, email verifikasi wajib sebelum sync aktif,
  semua input divalidasi Zod, log tanpa blob maupun token.
- Test integrasi server memakai Postgres di Docker (`docker-compose.test.yml` ditambah service).

**Catatan implementasi M12:**
- Token akses **opak** (hash SHA-256 di DB, 15 menit) + refresh token berotasi (60 hari) — bukan JWT,
  agar pencabutan perangkat langsung berlaku. Refresh lama dipakai lagi → perangkat dicabut.
- Pencabutan tidak menghapus sesi: perangkat yang dicabut menerima `device_revoked` (bukan sekadar
  `unauthorized`) sehingga app tahu harus menghapus data akun lokal (M13).
- Recovery dua langkah: `/auth/recover/start` (bukti recoveryAuth → AK terbungkus recovery key) lalu
  `/auth/recover/finish` (password baru). Semua sesi berakhir setelahnya.
- `POST /sync/records` memproses batch per record: `409` bila ada konflik baseRev, record lain tetap
  diterima; record yang melewati batas paket ada di `rejected` (tetap di outbox client).
- Login perangkat baru saat kuota penuh → `403 device_limit` + daftar perangkat; client mengulang
  dengan `replaceDeviceId`. Login ulang perangkat yang sama memakai `deviceId` (tidak terkena batas).
- Trial dimulai otomatis pada request sync pertama (sekali per akun). Paket awal di-seed lewat
  migrasi (`free` tanpa sync, `pro` 5 perangkat/500 host/100 key/500 snippet/100 tunnel, trial 14 hari).

**AC M12:**
- [x] Register → verifikasi email → login → pull/push record berjalan (integration test).
- [x] Server tidak pernah menerima password, AK, atau recovery key mentah (diuji dengan memeriksa payload).
- [x] Prelogin untuk email tak terdaftar mengembalikan salt palsu yang konsisten.
- [x] Push dengan `baseRev` usang ditolak `409`.
- [x] Perangkat yang dicabut ditolak di request berikutnya.
- [x] Batas paket (perangkat, host, dst.) ditegakkan di server, bukan hanya di client.

## M13 — Akun dan sync di aplikasi

- Settings › Akun: daftar/masuk, tampilkan & simpan recovery kit, status paket dan pemakaian
  (mis. "18 / 50 host"), daftar perangkat (nama, OS, terakhir aktif, cabut), keluar.
- Indikator sync di sidebar: tersinkron / menyinkron / offline / error / butuh upgrade.
- Alur tautkan vault lokal ke akun (enkripsi ulang ke AK, lalu merge) dengan ringkasan sebelum commit.
- Keluar dari akun: pilihan "simpan data di perangkat ini sebagai vault lokal" (DEK baru + password
  lokal) atau "hapus data akun dari perangkat ini".
- Semua kanal IPC baru mengikuti konvensi di CLAUDE.md (Zod, `guard`, `Result<T>`).
- Env `SHELLPORT_SYNC_URL=<url>` untuk test; E2E menjalankan **dua instance app** dengan
  `SHELLPORT_USER_DATA` berbeda terhadap server lokal.

**Catatan implementasi M13:**
- Vault mode `account` (`vault_meta.mode`): DEK = AK; salt/KDF & AK terbungkus dari server disimpan
  lokal → unlock offline dengan password akun. Menautkan vault lokal mengenkripsi ulang semua kolom
  rahasia ke AK dalam satu transaksi lalu memasukkan semua entitas ke outbox.
- **Satu recovery key**: recovery key akun menggantikan recovery key vault lokal (login mengirim AK
  terbungkus recovery key). Di layar terkunci, recovery berjalan lewat server sehingga password baru
  berlaku di semua perangkat. Ganti recovery key akun: `POST /auth/recovery-key` (baru).
- Sync dipicu ~1,5 detik setelah perubahan lokal, tiap 30 detik, saat jendela fokus, dan tombol
  "Sync sekarang"/indikator sidebar. Offline/5xx → backoff 5–60 detik.
- **Perangkat dicabut**: data TIDAK dihapus otomatis (beda dari rencana awal); pengguna memilih
  "simpan sebagai vault lokal" atau "hapus data akun dari perangkat ini" — mencegah kehilangan data bila
  server bermasalah.
- Riwayat konflik tampil di Settings › Akun & sync dengan tombol "Pulihkan" (versi kalah diterapkan
  ulang sebagai perubahan lokal baru).

**AC M13:**
- [x] Host yang dibuat di instance A muncul di instance B dalam ≤ 5 detik setelah sync dipicu (E2E).
- [x] Hapus di A → hilang di B; ubah bersamaan → konflik terselesaikan sesuai aturan dan tercatat di riwayat.
- [x] Vault lokal yang sudah berisi data bisa ditautkan ke akun tanpa kehilangan data.
- [x] Lupa password akun → pulih dengan recovery key (E2E).
- [x] App tetap bisa dipakai penuh saat offline; perubahan terkirim saat online lagi.

## M14 — Paket, trial, dan pembayaran

**Tabel `plans` (diatur admin, tanpa rilis app):**

| Kolom | Contoh Free | Contoh Pro |
| --- | --- | --- |
| `code`, `name` | `free`, Gratis | `pro`, Pro |
| `price`, `currency`, `interval` | 0 | Rp…/bulan, Rp…/tahun |
| `sync_enabled` | false | true |
| `max_devices` | — | 5 |
| `max_hosts`, `max_keys`, `max_snippets`, `max_forwards` | — (lokal tanpa batas) | 500 / 100 / 500 / 100 |
| `trial_days` | — | 14 |
| `features` (JSON) | `{}` | flag fitur berbayar berikutnya |

- `null` pada kolom batas = tanpa batas. Batas **hanya berlaku untuk data yang di-sync**; pemakaian
  lokal selalu gratis dan tanpa batas.
- **Entitlement** dihitung server dari paket + status langganan (`trialing`, `active`, `past_due`,
  `canceled`, `expired`) dan dikirim ke app lewat `/me/entitlements`. App menyimpan salinannya
  (bertanda tangan server, berlaku 7 hari) agar UI tetap benar saat offline.
- **Trial:** otomatis saat akun pertama kali mengaktifkan sync, tanpa kartu/pembayaran,
  satu kali per akun. App menampilkan sisa hari trial dan pengingat 3 hari sebelum habis.
- **Melebihi batas:** server menolak record *baru* yang melewati batas (`limit_exceeded`); data
  yang sudah ada tidak pernah dihapus. Login di perangkat baru saat kuota penuh → pilih perangkat
  yang dicabut atau upgrade.
- **Trial/langganan berakhir:** sync berhenti, data lokal di semua perangkat tetap utuh dan bisa
  dipakai. Data di server disimpan 90 hari lalu dihapus (dengan email pemberitahuan).
- **Pembayaran:** adapter `PaymentProvider` (checkout, webhook, portal) agar penyedia bisa diganti.
  Status langganan hanya berubah lewat webhook yang terverifikasi tanda tangannya.
- **Halaman admin** (`/admin`, dilindungi akun admin + 2FA): edit paket dan batas, lihat pengguna
  (email, paket, jumlah record per tipe, perangkat — **tanpa** isi data), perpanjang trial,
  berikan paket gratis (kode promo), audit log.

**AC M14:**
- [ ] Mengubah `max_hosts` di admin langsung berlaku tanpa rilis app (diuji).
- [ ] Akun baru mendapat trial sesuai `trial_days`; setelah habis, sync berhenti tapi data lokal utuh.
- [ ] Push melebihi batas ditolak dengan pesan upgrade di UI; data lama tidak terhapus.
- [ ] Webhook pembayaran (sandbox) mengaktifkan dan menghentikan langganan; webhook palsu ditolak.
- [ ] Batas perangkat ditegakkan saat login perangkat baru.

## Ancaman dan mitigasi

| Ancaman | Mitigasi |
| --- | --- |
| Database server bocor | Hanya ciphertext + hash Argon2id dari authKey; tanpa password, isi tidak bisa dibuka |
| Operator server / admin jahat | Zero-knowledge: admin tidak punya kunci; halaman admin hanya metadata |
| Server dibobol dan mengirim record palsu | GCM + AAD (id, type) menolak blob yang diubah atau ditukar antar record |
| Tebak password lewat prelogin/login | Rate limit, salt palsu untuk email tak terdaftar, Argon2id berat di client |
| Perangkat dicuri | Vault terkunci (auto-lock); cabut perangkat dari perangkat lain |
| Lupa password | Recovery key (lokal sejak M10, akun sejak M13); peringatan jelas bahwa tanpa keduanya data hilang |
| Pembayaran dimanipulasi dari client | Entitlement hanya dari server; status langganan hanya dari webhook bertanda tangan |
| Metadata bocor | Server tahu jumlah record per tipe dan waktu perubahan, tidak tahu isi (didokumentasikan di kebijakan privasi) |

## Keputusan yang masih terbuka

Default di bawah dipakai kalau tidak ada keputusan lain sebelum milestone terkait dikerjakan.

| Keputusan | Default | Dibutuhkan di |
| --- | --- | --- |
| Apple Developer ID (US$99/tahun) untuk auto-update & notarization macOS | Belum; macOS hanya notifikasi | M9 |
| Penyedia pembayaran | Perlu dipilih: lokal (Midtrans/Xendit: QRIS, VA, e-wallet) vs global (Paddle/Lemon Squeezy sebagai merchant of record, pajak diurus) | M14 |
| Harga, lama trial, batas paket Pro | Trial 14 hari, 5 perangkat, 500 host | M14 (bisa diubah kapan saja lewat admin) |
| Hosting server & domain | VPS sendiri + Docker Compose, domain `sync.<domain>` | M12 |
| Pengirim email (verifikasi, pengingat) | SMTP layanan transaksional | M12 |
