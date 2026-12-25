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

## Konvensi kode (ditetapkan di M0)

- Alias import: `@shared/*` → src/shared, `@renderer/*` → src/renderer.
- Kanal IPC baru: tambahkan nama di `IpcChannels` + skema Zod di `src/shared/ipc.ts`,
  tambahkan method di `ShellportApi`, daftarkan handler lewat `handle()` di
  `src/main/ipc/<domain>.ts`, lalu panggil dari `src/main/ipc/index.ts`.
- Preload hanya boleh import `electron`, `src/shared/channels.ts`, dan `import type` dari `src/shared` (preload berjalan di sandbox; jangan bawa zod/paket npm ke preload).
- Komponen shadcn ditaruh di `src/renderer/components/ui` (lihat components.json).
- Unit test di `tests/unit/**/*.test.ts` (Vitest).
- Database: ubah skema di `src/main/db/schema.ts`, lalu `npm run db:generate -- --name <nama>`
  untuk membuat migrasi di `drizzle/` (ikut di-commit dan di-package). Migrasi dijalankan otomatis saat app start.
- Rahasia disimpan lewat `vault.encrypt()` / `vault.decrypt()` (kolom `*_enc`); handler IPC yang
  butuh rahasia harus menolak bila `vault.isUnlocked()` false.
- Test DB pakai `memoryDb()` dan `FAST_ARGON2` dari `tests/helpers/db.ts`.
- Env `SHELLPORT_USER_DATA=<dir>` mengganti folder data app (untuk test E2E; jangan sentuh data asli).
- Kanal IPC yang menyentuh data pengguna wajib memakai `handle(..., { guard: () => vault.isUnlocked() })`.
- Operasi yang bisa gagal karena validasi pengguna mengembalikan `Result<T>` (lihat `src/shared/ipc.ts`)
  dengan pesan yang aman ditampilkan; error lain cukup di-throw.
- Data yang dikirim ke renderer memakai tipe `*Summary` tanpa kolom `*_enc` (mis. `hasPassword`).
- Dialog dengan form: taruh state form di komponen anak di dalam `DialogContent` (di-mount ulang
  tiap dialog dibuka) — jangan reset state lewat `useEffect` (dilarang lint react-hooks).
- Komponen shadcn: CLI `shadcn add` salah membaca alias `utils` di repo ini. Kalau dipakai,
  cek ulang import `cn` → `@renderer/lib/utils` dan jangan biarkan paket npm `cn` terinstall.
- SSH: logika koneksi ada di `src/main/ssh/` (tanpa Electron, bisa diuji langsung);
  `src/main/ipc/session.ts` hanya menjembatani ke webContents. Sesi baru: renderer membuat
  `sessionId` (UUID) dan berlangganan `onData/onStatus` SEBELUM memanggil `session.open`.
- Integration test: `npm run test:ssh:up` lalu `npm run test:integration`
  (server di 127.0.0.1:2222, user `shellport`/`shellport-test`, key `tests/fixtures/ssh/test_ed25519`).
  `npm test` tidak butuh Docker.
- Vault terkunci → semua sesi SSH ditutup (lihat `src/main/index.ts`).
- Keychain: parsing/generate key di `src/main/keys/parse.ts` (ssh2 + konversi PKCS#8).
  File key dipilih lewat dialog di main dan dirujuk dengan token — isi file tidak lewat renderer.
  Env `SHELLPORT_TEST_KEY_FILE=<path>` menggantikan dialog native untuk test E2E.
- Test yang menambah key ke server uji wajib membersihkan `~/.ssh/authorized_keys` (pakai marker + finally).
- Terminal: instance xterm hidup di `src/renderer/features/terminal/registry.ts` (di luar React).
  Komponen pane hanya memindahkan elemen terminal (`attachTerminal`) — jangan membuat/dispose
  xterm di dalam komponen, karena split/re-render akan menghapus scrollback.
- Tab = pohon pane (`src/renderer/lib/panes.ts`, fungsi murni); daun = sessionId.
- Shortcut lewat menu aplikasi (`src/main/menu.ts`) → event `ui:command` → `runUiCommand`.
  Di Windows/Linux pakai Ctrl+Shift (Ctrl+W/D/F dipakai shell).
- Reconnect memakai sessionId yang sama (scrollback tersambung); auto-reconnect hanya jika
  status `reconnectable` (koneksi putus setelah tersambung, bukan `exit`/gagal auth).
- Elemen UI di atas terminal yang menangani Escape wajib `preventDefault()` agar ESC tidak bocor ke shell.
- Server uji mematikan `PerSourcePenalties` (OpenSSH ≥ 9.8) karena test reconnect sengaja
  mematikan proses sesi; server sungguhan bisa menolak koneksi sementara setelah crash.
- Test E2E (CDP): aktifkan `Emulation.setFocusEmulationEnabled` agar Clipboard API berjalan.
- SFTP: `src/main/sftp/sftp-manager.ts` (tanpa Electron). Satu channel SFTP untuk browsing,
  satu channel per transfer (fastGet/fastPut, 32×32 KiB) — batal = tutup channel transfer itu.
  Maks. 2 transfer berjalan per koneksi. Folder diekspansi rekursif menjadi transfer per file.
- Hapus file lokal = pindah ke Trash (`shell.trashItem`), hapus remote = permanen (rekursif).
- Tab workspace adalah union `terminal | sftp` (`src/renderer/stores/sessions.ts`); tutup tab
  apa pun lewat `closeWorkspaceTab`.
- Uji 1 GB (`tests/integration/sftp.test.ts`) menulis ~1 GB ke container uji; Docker Desktop
  tidak langsung mengembalikan ruang disk ke macOS.
- Koneksi SSH apa pun (terminal, SFTP, tunnel) dibuat lewat `connectClient` di
  `src/main/ssh/connect.ts` — di situlah jump host (forwardOut) ditangani dan host key KEDUA host
  diverifikasi. Jump host memakai kredensial tersimpan; password sekali pakai hanya untuk host tujuan.
- Port forwarding: `src/main/forward/` (ForwardManager + SOCKS5 minimal). Satu koneksi SSH per tunnel;
  semua tunnel dihentikan saat vault terkunci. Bind non-loopback wajib konfirmasi di UI.
- Snippet dijalankan sebagai paste (bracketed) + Enter ke pane fokus (`features/snippets/run.ts`).
- Server uji: `ssh` (127.0.0.1:2222, juga jump host) dan `ssh-target` (hanya terjangkau dari `ssh`).
  Integration test yang memanggil server sambil menjalankan tunnel di proses yang sama wajib
  memakai `execFile` async (execFileSync memblokir event loop → deadlock).
- Error di handler IPC: detail ke `logs/main.log` (disensor via `src/main/log.ts`), renderer
  hanya menerima "Terjadi kesalahan internal". Pesan yang memang untuk pengguna → kembalikan `Result`.
- E2E: `npm run test:e2e` (Playwright + Electron, butuh server uji). Shortcut menu diklik lewat
  `clickMenu()`; output terminal diverifikasi lewat fitur search (canvas WebGL tidak bisa dibaca DOM).
- Packaging: `build/after-pack.cjs` menolak build bila modul native untuk target tidak ada.
  macOS x64 hanya bisa dibangun di Mac Intel (argon2 tanpa prebuild darwin-x64).
- Import (fase 2): parser `src/main/import/ssh-config.ts` & `csv.ts` (murni, teruji), orkestrasi di
  `import-service.ts` (preview → token → commit). Isi private key hanya dibaca main saat commit.
  Env `SHELLPORT_SSH_CONFIG` / `SHELLPORT_TEST_IMPORT_FILE` untuk test. Key fixture yang dipakai
  `ssh` CLI: pakai `sshCliKeyPath()` (git checkout = mode 0644, ssh menolaknya).
- Export/import vault: `src/main/vault/transfer.ts` (format di `docs/vault-export-format.md`).
  Id entitas WAJIB dipertahankan lintas perangkat (pondasi sync). Tabel/kolom baru yang berisi data
  pengguna harus ikut ditambahkan ke payload + aturan merge + test `vault-transfer.test.ts`.
  Env `SHELLPORT_TEST_EXPORT_FILE` / `SHELLPORT_TEST_VAULT_FILE` mengganti dialog file untuk test.
- Fase 3 (auto-update, vault v2, sync, paket berbayar): rencana & AC di `docs/SYNC-PLAN.md` (M9–M14).
- Auto-update: logika murni di `src/main/update/policy.ts`, siklus di `update-service.ts` (updater
  di-inject → teruji tanpa jaringan). Mode `auto` (Windows, AppImage) / `manual` (macOS unsigned, deb:
  hanya notifikasi) / `disabled`. macOS auto penuh baru setelah code signing (`MAC_AUTO_UPDATE`).
  Env `SHELLPORT_UPDATE_FEED=<url>` = feed generic untuk test, `off` = mati; `launchApp()` E2E selalu
  mengirim `off` kecuali di-override. Jangan pernah memeriksa update ke GitHub dari test.
- Vault v2 (M10): DEK acak dibungkus kunci password (Argon2id) & recovery key (HKDF), lihat
  `src/main/vault/vault.ts` dan `recovery-key.ts`. Ganti password/recovery hanya membungkus ulang DEK —
  JANGAN mengenkripsi ulang kolom `*_enc`. Vault v1 dimigrasi otomatis saat unlock.
  Recovery key dibuat & dipasang di main (draft → konfirmasi satu grup); renderer hanya menampilkan,
  file ditulis main (env `SHELLPORT_TEST_RECOVERY_FILE` untuk test). Helper E2E `setupVault()`
  menyelesaikan langkah recovery key dan mengembalikan key-nya; vault manual → `confirmRecoveryKey()`.
- Sync (M11): engine di `src/main/sync/` (tanpa Electron/jaringan; transport di-inject), kontrak di
  `src/shared/sync.ts`. Outbox `sync_changes` & `updated_at` diisi TRIGGER SQLite (`drizzle/0003_*.sql`),
  bukan kode repo — jalur tulis baru otomatis tercatat. Kolom yang ditambah ke tabel ber-trigger: cek
  daftar `UPDATE OF` di trigger (kolom khusus perangkat seperti `last_connected_at` sengaja tidak memicu).
  Engine menerapkan record dengan baris `sync_applying` (type,key) → entitas itu tidak dicatat, tapi
  efek turunannya (cascade/SET NULL) tetap dicatat & dikirim. Test: `tests/helpers/sync.ts`
  (`FakeSyncServer`, `makeDevice`); uji stres `SYNC_FUZZ_SEEDS=400 npx vitest run tests/unit/sync-engine.test.ts`.
- Server sync (M12): paket terpisah di `server/` (Fastify + Postgres + Drizzle pg, bundle esbuild,
  image `server/Dockerfile` dibangun dari root). Kontrak bersama: `src/shared/account.ts` & `sync.ts`
  (jangan duplikasi di server). Kripto akun client: `src/main/account/account-crypto.ts` (murni).
  `npm run typecheck` ikut mengecek server → butuh `npm run server:install`. Test server:
  `npm run test:ssh:up` (ada Postgres 127.0.0.1:5433) lalu `npm run test:server`; `npm test` tidak
  menjalankannya. Test server memakai engine M11 sungguhan lewat `httpTransport()` (app.inject).
  Drizzle app (SQLite) ≠ drizzle server (pg): jangan campur operator `eq` antar keduanya.
- Akun & sync di app (M13): `src/main/account/account-service.ts` (tanpa Electron; diuji melawan server
  sungguhan di `server/tests/account-service.test.ts`). Vault mode `account`: DEK = AK, unlock offline
  dengan password akun; menautkan vault lokal = `vault.linkAccount()` (enkripsi ulang SEMUA `*_enc` lewat
  `src/main/vault/reencrypt.ts` — kolom `*_enc` baru wajib ditambahkan di sana; test memindai skema).
  Refresh token WAJIB single-flight (dipakai dua kali = server mencabut perangkat). Env
  `SHELLPORT_SYNC_URL` = server default. E2E `tests/e2e/sync.spec.ts` menjalankan `server/dist/server.mjs`
  + Postgres test; tunggu sync lewat `window.api.account.summary()`, bukan teks indikator.
- SQLite: `ALTER TABLE ADD COLUMN` dengan default ekspresi gagal di tabel berisi data → pakai default
  konstan + `$defaultFn`, dan uji migrasi pada DB yang sudah berisi baris.
- Rilis: feed `latest*.yml` ikut diunggah ke draft release; updater baru melihatnya setelah release
  di-*publish*. macOS arm64/x64 dibangun terpisah → `latest-mac.yml` digabung `scripts/merge-latest-mac.ts`.
