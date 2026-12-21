# Shellport

Aplikasi desktop SSH client (Windows, macOS, Linux) dengan host manager, terminal bertab,
SFTP, port forwarding, snippet, dan keychain SSH key. Semua data tersimpan lokal dan
terenkripsi dengan master password. Rencana lengkap: [docs/PLAN.md](docs/PLAN.md).

## Fitur

- **Vault** — master password (Argon2id) + enkripsi per-field AES-256-GCM; auto-lock saat idle,
  sleep, atau layar terkunci. Mengunci vault menutup semua sesi, SFTP, dan tunnel.
- **Backup & pindah perangkat** — export seluruh vault ke file `.shellport` terenkripsi dan import di
  perangkat lain (merge tanpa duplikat). Format: [docs/vault-export-format.md](docs/vault-export-format.md).
- **Hosts** — grup, tag, warna, pencarian, duplikasi, drag antar grup, jump host (1 level).
- **Import** — dari `~/.ssh/config` (Include, `Host *`, IdentityFile → Keychain, ProxyJump → jump host,
  Local/Remote/DynamicForward → preset tunnel) atau CSV (`label,hostname,port,username,group,tags`),
  dengan preview sebelum disimpan.
- **Terminal** — xterm.js, tab, split pane, search, tema (6 preset), font, cursor,
  copy-on-select, reconnect otomatis dengan backoff, verifikasi host key (SHA256).
- **Keychain** — import (OpenSSH, PEM, PKCS#8, PuTTY; passphrase), generate Ed25519/RSA 4096.
- **SFTP** — panel lokal/remote, drag-and-drop (termasuk dari Finder/Explorer), antrean transfer
  berbasis stream (uji 1 GB), batal, rename, hapus, folder baru.
- **Port forwarding** — local (-L), remote (-R), dynamic SOCKS5 (-D).
- **Snippets** — variabel `{{nama}}`, panel samping, command palette (⌘K / Ctrl+Shift+K).

## Menjalankan

Butuh Node.js 24 dan npm.

```bash
npm install
npm run dev
```

Data dev tersimpan di folder data aplikasi (`~/Library/Application Support/shellport` di macOS).
Lupa master password dev? Hapus `shellport.db` di folder itu.

## Pengujian

```bash
npm run typecheck && npm run lint && npm test   # unit (tanpa Docker)

npm run test:ssh:up         # server SSH uji di Docker (127.0.0.1:2222 + host internal)
npm run test:integration    # SSH, SFTP (termasuk 1 GB), jump host, port forwarding
npm run test:e2e            # Playwright + Electron: onboarding → host → connect → perintah
npm run test:ssh:down
```

E2E terhadap aplikasi yang sudah di-package:
`SHELLPORT_E2E_APP=dist/mac-arm64/Shellport.app/Contents/MacOS/Shellport npx playwright test`.

## Build installer

```bash
npm run build:mac     # .dmg untuk arsitektur mesin ini
npm run build:win     # .exe (NSIS) x64
npm run build:linux   # .AppImage + .deb x64
```

Installer dibangun tanpa code signing (di luar lingkup MVP). Hook `build/after-pack.cjs` menggagalkan
build bila modul native (`better-sqlite3`, `argon2`) untuk OS/arsitektur target tidak ikut ter-package.

- **macOS Intel (x64)** harus dibangun di Mac Intel: `argon2` tidak punya prebuild darwin-x64 dan
  dikompilasi dari source saat `npm install`.
- **Windows/Linux dari Mac Apple Silicon** butuh Rosetta 2 (alat NSIS/AppImage adalah binary x86_64).
- CI (`.github/workflows/build.yml`) menjalankan semua tes lalu membangun keempat target di
  mesin aslinya.

## Keamanan

- Password, private key, passphrase, dan kunci vault hanya ada di main process; renderer berjalan
  dengan `contextIsolation`, `sandbox`, tanpa `nodeIntegration`, dan semua input IPC divalidasi Zod.
- Log main process (`<data app>/logs/main.log`) disensor dari private key/password.
- Host key baru harus dikonfirmasi; host key yang berubah diblokir kecuali diterima eksplisit.
- Tunnel default bind ke `127.0.0.1`; alamat lain butuh konfirmasi.

## Batasan yang diketahui (MVP)

- Belum ada sync otomatis (baru export/import manual), auto-update, atau code signing.
- Import `ssh_config`: blok `Match`, `ProxyCommand`, dan ProxyJump bertingkat dilewati (dengan peringatan).
- Jump host maksimal 1 level dan harus menyimpan kredensialnya sendiri.
- Koneksi SFTP yang putus perlu dibuka ulang (belum auto-reconnect).
- Shortcut Windows/Linux memakai Ctrl+Shift (Ctrl+W/D/F/K dipakai shell).
