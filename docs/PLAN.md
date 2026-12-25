# Rencana MVP aplikasi SSH client ala Termius

Dec 20, 2026 · @Arif Subarkah

## Ringkasan

MVP ini adalah aplikasi desktop SSH client (nama kerja: **Shellport**) untuk Windows, macOS, dan Linux, dengan inti fitur seperti Termius: daftar host, terminal bertab, SFTP, port forwarding, snippet, dan manajemen SSH key. Semua data tersimpan lokal dan terenkripsi; tidak ada server/cloud di MVP.

**Tujuan MVP:** satu developer bisa menyimpan puluhan server, membuka beberapa sesi SSH sekaligus, transfer file, dan membuat tunnel tanpa membuka terminal sistem.

**Cara pakai dokumen ini dengan Claude Code:**

1. Simpan dokumen ini sebagai `docs/PLAN.md` di root repo baru (ekspor ke Markdown).
2. Minta Claude Code membaca `docs/PLAN.md` lalu mengerjakan **satu milestone per sesi**, sesuai urutan di bagian Roadmap.
3. Setiap milestone selesai jika semua acceptance criteria-nya lolos dan `npm run typecheck && npm test` hijau.
4. Salin bagian “Instruksi untuk Claude Code” ke `CLAUDE.md` di root repo.

## Lingkup

MVP mencakup tujuh area fitur; sync cloud, tim, dan mobile sengaja ditunda ke fase berikutnya.

| Area | Masuk MVP | Ditunda (pasca-MVP) |
| --- | --- | --- |
| Host | Tambah/edit/hapus host, grup, tag, pencarian, duplikasi | Import dari `~/.ssh/config` dan CSV (fase 2) |
| Autentikasi | Password, private key (OpenSSH, ed25519/RSA/ECDSA), passphrase, SSH agent | FIDO2/hardware key, 2FA keyboard-interactive lanjutan |
| Terminal | Tab, split pane (horizontal/vertikal), tema, font, copy/paste, search, auto-reconnect | Recording sesi, broadcast input ke banyak sesi |
| SFTP | Browser file remote + lokal, upload/download drag-and-drop, rename, hapus, buat folder, progress | Edit file remote in-place, sync folder |
| Port forwarding | Local (-L), remote (-R), dynamic/SOCKS (-D), simpan sebagai preset | Auto-start rule saat app dibuka |
| Snippet | Simpan perintah, variabel `{{nama}}`, jalankan ke sesi aktif | Snippet dengan multi-step/skrip |
| Keamanan | Vault lokal terenkripsi dengan master password, known\_hosts verification | Biometrik, sync E2E terenkripsi |
| Lainnya | Jump host (ProxyJump) 1 level, keyboard shortcut, light/dark | Sync cloud, team sharing, mobile app, Mosh, Telnet, serial |

## Tech stack

Stack utama adalah Electron + React + TypeScript, dengan koneksi SSH ditangani library `ssh2` di main process. Gunakan versi stabil terbaru dari setiap paket saat proyek dibuat.

| Lapisan | Pilihan | Alasan |
| --- | --- | --- |
| Shell aplikasi | Electron + `electron-vite` | `ssh2` butuh Node.js (TCP mentah); Electron memberi Node di main process dan UI web di renderer |
| Bahasa | TypeScript (strict) | Tipe bersama antara main, preload, dan renderer |
| UI | React + Tailwind CSS + shadcn/ui (Radix) | Komponen siap pakai, mudah dibuat mirip Termius |
| State UI | Zustand | Ringan, cukup untuk tab/sesi/host |
| Terminal | `@xterm/xterm` + addon `fit`, `search`, `web-links`, `webgl` | Standar de facto (dipakai VS Code) |
| SSH & SFTP | `ssh2` | Mendukung shell, SFTP, forwarding, agent, jump host |
| Database lokal | `better-sqlite3` + Drizzle ORM | Cepat, sinkron, migrasi terkelola |
| Enkripsi | Node `crypto` (AES-256-GCM) + `argon2` untuk derivasi kunci | Vault master password yang kuat |
| Validasi | Zod | Validasi payload IPC dan form |
| Test | Vitest (unit), Playwright for Electron (E2E) | Satu ekosistem dengan Vite |
| Packaging | `electron-builder` | Installer .exe/.dmg/.AppImage/.deb + auto-update nanti |
| Lint/format | ESLint + Prettier | Konsistensi kode |

Alternatif yang dipertimbangkan: **Tauri** (lebih ringan) ditolak untuk MVP karena SSH harus ditulis di Rust (`russh`), menambah kompleksitas; bisa ditinjau ulang setelah MVP.

## Arsitektur

Semua koneksi jaringan, kredensial, dan database hidup di **main process**; renderer hanya UI dan tidak pernah melihat password atau private key.

*Diagram: Kredensial hanya hidup di main process, tidak pernah di renderer (arsitektur Electron · renderer, preload, main process, penyimpanan, server)*

Renderer hanya bicara ke main lewat API preload; main yang membuka koneksi SSH/SFTP dan satu-satunya yang memegang kunci vault.

**Aturan arsitektur:**

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` di renderer.
- Preload mengekspos API bertipe lewat `contextBridge` (`window.api.hosts.list()`, dst.), bukan `ipcRenderer` mentah.
- Setiap handler IPC memvalidasi input dengan Zod.
- Data terminal mengalir lewat channel per sesi: `session:data:<id>` (main → renderer) dan `session:write:<id>` (renderer → main). Gunakan batching \~16 ms agar UI tidak tersendat saat output besar.
- `SessionManager` di main menyimpan peta `sessionId → { client, stream, sftp, forwards }` dan membersihkan semuanya saat tab ditutup.

**Kanal IPC utama:**

| Domain | Contoh kanal | Arah |
| --- | --- | --- |
| vault | `vault:status`, `vault:setup`, `vault:unlock`, `vault:lock` | invoke |
| hosts | `hosts:list`, `hosts:upsert`, `hosts:delete`, `groups:*` | invoke |
| keys | `keys:list`, `keys:import`, `keys:generate`, `keys:delete` | invoke |
| session | `session:open`, `session:resize`, `session:close`, `session:data:<id>`, `session:status:<id>` | invoke + event |
| hostkey | `hostkey:verify` (minta konfirmasi user untuk fingerprint baru/berubah) | event + reply |
| sftp | `sftp:list`, `sftp:upload`, `sftp:download`, `sftp:rename`, `sftp:delete`, `sftp:mkdir`, `sftp:progress:<id>` | invoke + event |
| forward | `forward:start`, `forward:stop`, `forward:list` | invoke |
| snippets | `snippets:list`, `snippets:upsert`, `snippets:delete` | invoke |

**Struktur folder:**

```text
shellport/
├─ CLAUDE.md
├─ docs/PLAN.md
├─ electron.vite.config.ts
├─ src/
│  ├─ main/
│  │  ├─ index.ts            # bootstrap window, register IPC
│  │  ├─ ipc/                # satu file per domain (hosts.ts, session.ts, ...)
│  │  ├─ ssh/                # SessionManager, connect, jump host, forwarding
│  │  ├─ sftp/               # operasi SFTP + antrean transfer
│  │  ├─ vault/              # derivasi kunci, encrypt/decrypt
│  │  └─ db/                 # schema Drizzle, migrasi, repository
│  ├─ preload/index.ts       # contextBridge API
│  ├─ shared/                # tipe + skema Zod dipakai main & renderer
│  └─ renderer/
│     ├─ App.tsx
│     ├─ features/           # hosts/, terminal/, sftp/, forwarding/, snippets/, keys/, settings/
│     ├─ components/ui/      # shadcn
│     └─ stores/             # Zustand
└─ tests/ (unit/, e2e/)
```

## Model data dan keamanan

Data disimpan di satu file SQLite di folder `userData` Electron; semua field rahasia dienkripsi per-field dengan kunci dari master password.

**Tabel:**

| Tabel | Kolom utama | Rahasia (terenkripsi) |
| --- | --- | --- |
| `groups` | id, name, parent\_id, sort\_order, color | — |
| `hosts` | id, group\_id, label, hostname, port, username, auth\_type (`password` / `key` / `agent`), key\_id, jump\_host\_id, tags (JSON), color, last\_connected\_at, created\_at, updated\_at | `password_enc` |
| `ssh_keys` | id, label, type, public\_key, fingerprint, created\_at | `private_key_enc`, `passphrase_enc` |
| `known_hosts` | id, hostname, port, key\_type, fingerprint\_sha256, first\_seen\_at | — |
| `port_forwards` | id, host\_id, label, type (`local` / `remote` / `dynamic`), bind\_address, bind\_port, dest\_host, dest\_port | — |
| `snippets` | id, label, command, tags (JSON), created\_at | — |
| `settings` | key, value (JSON) | — |
| `vault_meta` | salt, argon2 params, verifier\_enc, version, dek\_wrapped\_pw, dek\_wrapped\_rec, recovery\_created\_at (v2, lihat `docs/SYNC-PLAN.md` › M10) | — |

**Vault master password:**

1. Saat pertama kali dibuka, user membuat master password. App membuat `salt` acak 16 byte dan menurunkan kunci 32 byte dengan Argon2id.
2. App menyimpan `verifier_enc` (string tetap yang dienkripsi) untuk memeriksa password saat unlock; kunci itu sendiri tidak pernah disimpan.
3. Setiap field rahasia dienkripsi AES-256-GCM dengan IV acak 12 byte; format simpan: `v1:<iv_b64>:<tag_b64>:<cipher_b64>`.
4. Kunci hanya ada di memori main process selama vault terbuka. Auto-lock setelah idle (default 15 menit, bisa diatur) dan saat sistem sleep.
5. Opsional: “Ingat di perangkat ini” menyimpan kunci lewat Electron `safeStorage` (Keychain / DPAPI / libsecret).

**Verifikasi host key:** saat koneksi, fingerprint SHA256 dibandingkan dengan `known_hosts`. Host baru → dialog konfirmasi berisi fingerprint. Fingerprint berubah → peringatan merah dan koneksi diblokir sampai user menerima secara eksplisit.

**Larangan:** jangan pernah mengirim password/private key ke renderer, menulisnya ke log, atau menyimpannya di plaintext.

## Spesifikasi fitur

Tata letak mengikuti pola Termius: sidebar kiri (Hosts, Keychain, Port Forwarding, Snippets, Settings), area konten di tengah, dan bar tab sesi di atas. Setiap fitur di bawah dianggap selesai jika semua acceptance criteria (AC) terpenuhi.

### 1. Vault dan onboarding

- [ ] AC: Pertama kali dibuka, app meminta pembuatan master password (min. 8 karakter, konfirmasi ulang).
- [ ] AC: Pada pembukaan berikutnya, layar unlock muncul; password salah menampilkan error tanpa membocorkan detail.
- [ ] AC: Menu “Lock now” dan auto-lock idle menutup vault dan menghapus kunci dari memori.

### 2. Manajemen host

- [ ] AC: Form host berisi label, hostname/IP, port (default 22), username, metode auth, key, jump host, grup, tag, warna.
- [ ] AC: Daftar host bisa ditampilkan grid/list, dicari (label, hostname, tag) dengan hasil < 100 ms untuk 500 host.
- [ ] AC: Grup bisa dibuat, diganti nama, dihapus (host pindah ke “Ungrouped”), dan host bisa di-drag antar grup.
- [ ] AC: Double-click host membuka sesi SSH di tab baru; klik kanan memberi Edit, Duplicate, Delete, Open SFTP.

### 3. Terminal

- [ ] AC: Sesi menampilkan shell interaktif dengan warna, Unicode, dan aplikasi full-screen (vim, htop) berjalan benar.
- [ ] AC: Resize jendela mengirim ukuran baru ke server (`setWindow`).
- [ ] AC: Bisa membuka ≥ 10 tab sekaligus; tab menampilkan status (connecting, connected, disconnected).
- [ ] AC: Split pane horizontal/vertikal di dalam satu tab, masing-masing sesi independen.
- [ ] AC: Copy saat seleksi (opsional), paste dengan Ctrl/Cmd+Shift+V, search dengan Ctrl/Cmd+F.
- [ ] AC: Saat koneksi putus, muncul banner “Disconnected — Reconnect”; auto-reconnect opsional dengan backoff.
- [ ] AC: Pengaturan tema (min. 4 preset, termasuk light dan dark), font family, ukuran font, cursor style.

### 4. Keychain (SSH key)

- [ ] AC: Import private key dari file atau paste (OpenSSH/PEM), dengan passphrase opsional.
- [ ] AC: Generate key ed25519 atau RSA 4096 di dalam app; tombol salin public key.
- [ ] AC: Key yang masih dipakai host tidak bisa dihapus tanpa konfirmasi yang menyebutkan host terkait.

### 5. SFTP

- [ ] AC: Tampilan dua panel: lokal (kiri) dan remote (kanan), dengan navigasi path, ukuran, tanggal, permission.
- [ ] AC: Upload/download lewat drag-and-drop antar panel dan dari file explorer OS.
- [ ] AC: Antrean transfer menampilkan progress, kecepatan, dan tombol batal; file ≥ 1 GB berhasil tanpa memori melonjak (gunakan stream).
- [ ] AC: Rename, hapus (dengan konfirmasi), buat folder, refresh.

### 6. Port forwarding

- [ ] AC: Buat preset local, remote, atau dynamic (SOCKS5) yang terhubung ke sebuah host.
- [ ] AC: Start/stop dari daftar; status aktif terlihat; error port sudah dipakai ditampilkan jelas.
- [ ] AC: Tunnel lokal default bind ke `127.0.0.1`; bind ke `0.0.0.0` memerlukan konfirmasi.

### 7. Snippets

- [ ] AC: Buat snippet dengan variabel `{{nama}}`; saat dijalankan, app meminta nilai variabel.
- [ ] AC: Snippet bisa dikirim ke sesi aktif dari panel samping atau command palette (Ctrl/Cmd+K).

### 8. Jump host

- [ ] AC: Host dengan `jump_host_id` terhubung lewat `forwardOut` dari koneksi jump host; verifikasi host key berlaku untuk keduanya.

## Roadmap milestone

MVP dibagi menjadi 9 milestone berurutan; setiap milestone menghasilkan app yang bisa dijalankan (`npm run dev`) dan satu commit/PR tersendiri.

1. **M0 — Scaffold.** Init `electron-vite` (React + TS), Tailwind, shadcn/ui, ESLint/Prettier, Vitest, struktur folder, preload `contextBridge` kosong bertipe. *Selesai jika:* jendela app terbuka, `npm run typecheck`, `npm test`, `npm run lint` lolos.
2. **M1 — Database dan vault.** Drizzle + better-sqlite3, migrasi semua tabel, modul `vault` (Argon2id + AES-GCM), layar setup/unlock/lock. *Selesai jika:* unit test encrypt/decrypt dan unlock salah/benar lolos; AC fitur 1 terpenuhi.
3. **M2 — Host manager UI.** Layout sidebar, CRUD host & grup, pencarian, tag, IPC `hosts:*`. *Selesai jika:* AC fitur 2 (kecuali membuka sesi) terpenuhi.
4. **M3 — Sesi SSH + terminal.** `SessionManager`, `ssh2` shell, xterm.js, tab, resize, status, known\_hosts dialog, auth password/key/agent. *Selesai jika:* bisa SSH ke server uji dan menjalankan vim/htop; AC fitur 3 (tanpa split) terpenuhi.
5. **M4 — Keychain.** Import/generate key, hubungkan ke host. *Selesai jika:* AC fitur 4 terpenuhi dan login berbasis key berjalan.
6. **M5 — Terminal lanjutan.** Split pane, search, tema, font, reconnect, keyboard shortcut. *Selesai jika:* sisa AC fitur 3 terpenuhi.
7. **M6 — SFTP.** Panel ganda, antrean transfer berbasis stream, drag-and-drop. *Selesai jika:* AC fitur 5 terpenuhi, termasuk uji file 1 GB.
8. **M7 — Port forwarding, snippets, jump host.** *Selesai jika:* AC fitur 6, 7, dan 8 terpenuhi.
9. **M8 — Polish dan packaging.** Command palette, empty state, error handling, ikon, `electron-builder` untuk Windows/macOS/Linux, E2E Playwright untuk alur utama. *Selesai jika:* installer terbangun di ketiga OS dan E2E “tambah host → connect → jalankan perintah” lolos.

**Setelah MVP (fase 2+):** import `~/.ssh/config`, sync terenkripsi end-to-end dengan backend, team vault, mobile app (React Native), auto-update, Mosh/serial.

**Fase 2 (selesai):** import `~/.ssh/config` & CSV, export/import vault terenkripsi.

**Fase 3 — rincian dan AC di `docs/SYNC-PLAN.md`:**

10. **M9 — Auto-update.** `electron-updater` + GitHub Releases; macOS hanya notifikasi sampai ada code signing.
11. **M10 — Vault v2.** Key wrapping, recovery key, ganti master password, migrasi v1.
12. **M11 — Mesin sync (client).** `updated_at` + tombstone di semua tabel, record terenkripsi, merge, diuji dengan server palsu.
13. **M12 — Server sync.** `server/` (Fastify + Postgres), akun zero-knowledge, perangkat, API record, penegakan batas.
14. **M13 — Akun & sync di app.** UI akun, tautkan vault, sync latar belakang, kelola perangkat, recovery.
15. **M14 — Paket, trial, pembayaran.** Paket & batas diatur admin, trial, webhook pembayaran, halaman admin.

Sesudahnya: team vault, mobile app, 2FA akun, Mosh/serial.

## Testing dan lingkungan uji

Uji SSH dilakukan terhadap server lokal di Docker, sehingga tidak perlu server sungguhan.

- Tambahkan `docker-compose.test.yml` dengan image `linuxserver/openssh-server` (port 2222, satu user password + satu user key).
- Unit test (Vitest): vault, repository DB, parser variabel snippet, validasi Zod.
- Integration test (Vitest + Docker): connect password, connect key, SFTP upload/download, local forward.
- E2E (Playwright Electron): onboarding → tambah host → connect → `echo hello` tampil di terminal.

## Packaging

- `electron-builder` target: Windows `nsis`, macOS `dmg` (x64 + arm64), Linux `AppImage` + `deb`.
- `better-sqlite3` dan `argon2` adalah modul native: jalankan `electron-builder install-app-deps` (postinstall) agar dibangun ulang untuk versi Electron.
- Code signing (Apple notarization, sertifikat Windows) di luar lingkup MVP; build tanpa tanda tangan cukup untuk uji internal.

## Risiko

| Risiko | Dampak | Mitigasi |
| --- | --- | --- |
| Modul native gagal build di OS tertentu | Install/build rusak | Rebuild via `install-app-deps`; uji CI di 3 OS; fallback `@node-rs/argon2` |
| Output terminal besar membuat UI lag | UX buruk | Batching IPC, addon WebGL xterm, batasi scrollback (default 10.000 baris) |
| Kebocoran kredensial ke renderer/log | Keamanan | Rahasia hanya di main, redaksi logger, review khusus di M1 dan M3 |
| Kompatibilitas algoritma server lama | Gagal connect | Expose opsi algoritma `ssh2` di pengaturan host lanjutan |
| Kehilangan master password | Data tidak bisa dipulihkan | Peringatan jelas saat setup; export terenkripsi (fase 2); recovery key di vault v2 (M10) |

## Instruksi untuk Claude Code

Salin blok ini ke `CLAUDE.md` di root repo:

```markdown
# Shellport — panduan untuk Claude Code

- Rencana lengkap ada di docs/PLAN.md. Baca dulu sebelum mulai.
- Kerjakan SATU milestone per sesi, sesuai urutan di bagian "Roadmap milestone".
  Jangan mengerjakan fitur dari milestone berikutnya.
- Di awal sesi: sebutkan milestone yang dikerjakan dan daftar AC-nya.
- Di akhir sesi: jalankan `npm run typecheck && npm run lint && npm test`,
  laporkan AC mana yang sudah terpenuhi, lalu buat commit dengan pesan `feat(Mx): ...`.
- TypeScript strict, tanpa `any` kecuali ada komentar alasannya.
- Keamanan (wajib):
  - Password, private key, passphrase, dan kunci vault hanya boleh ada di main process.
  - Jangan pernah log nilai rahasia. Jangan simpan rahasia sebagai plaintext.
  - Renderer: contextIsolation true, nodeIntegration false, sandbox true.
  - Semua input IPC divalidasi dengan Zod (skema di src/shared).
- Tipe dan skema bersama ditaruh di src/shared, jangan diduplikasi.
- Untuk uji SSH gunakan docker-compose.test.yml (server di localhost:2222),
  jangan menghubungi server lain.
- Jika ada keputusan desain yang tidak tercakup PLAN.md, tanyakan dulu.
```
