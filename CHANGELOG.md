# Changelog

## Unreleased

### Fitur
- **Pembaruan otomatis** — Windows dan Linux AppImage mengunduh versi baru di latar belakang dan
  memasangnya saat restart (dengan konfirmasi bila masih ada sesi/transfer/tunnel). macOS dan
  paket deb memberi tahu versi baru dan membuka halaman unduhan. Atur di Settings › Tentang & pembaruan.
- **Recovery key** — vault baru wajib menyimpan recovery key (8 grup × 4 karakter). Lupa master
  password? Pilih "Pakai recovery key" di layar terkunci lalu buat password baru. Vault lama
  diperbarui otomatis saat dibuka dan diingatkan untuk membuat recovery key.
- **Ganti master password** di Settings › Keamanan (data tidak dienkripsi ulang).
- **Akun & sync antar perangkat** (Settings › Akun & sync) — data terenkripsi end-to-end; server
  tidak bisa membaca host, password, atau SSH key. Tautkan vault yang sudah ada atau masuk dari
  perangkat baru, sync otomatis di latar belakang (juga saat offline: dikirim saat tersambung lagi),
  daftar & cabut perangkat, riwayat konflik dengan opsi pulihkan, recovery key akun.

## v0.1.0

Rilis pertama Shellport — SSH client desktop untuk macOS, Windows, dan Linux.

### Fitur
- **Vault terenkripsi** — master password (Argon2id) + AES-256-GCM; auto-lock saat idle, sleep, atau layar terkunci.
- **Hosts** — grup, tag, warna, pencarian, duplikasi, drag antar grup, jump host (ProxyJump 1 level).
- **Terminal** — tab, split pane, search, 6 tema, font & cursor, copy-on-select, reconnect otomatis,
  verifikasi host key (SHA256).
- **Keychain** — import key (OpenSSH, PEM, PKCS#8, PuTTY; dengan passphrase), generate Ed25519 / RSA 4096.
- **SFTP** — panel lokal/remote, drag-and-drop (termasuk dari Finder/Explorer), antrean transfer berbasis stream.
- **Port forwarding** — local (-L), remote (-R), dynamic SOCKS5 (-D).
- **Snippets** — variabel `{{nama}}`, panel samping, command palette (⌘K / Ctrl+Shift+K).
- **Import host** dari `~/.ssh/config` dan CSV, dengan preview.
- **Backup & pindah perangkat** — export/import vault ke file `.shellport` terenkripsi.

### Unduh
| Sistem | File |
| --- | --- |
| macOS Apple Silicon (M1–M4) | `shellport-<versi>-mac-arm64.dmg` |
| macOS Intel | `shellport-<versi>-mac-x64.dmg` |
| Windows 10/11 (64-bit) | `shellport-<versi>-win-x64-setup.exe` |
| Linux (AppImage, semua distro) | `shellport-<versi>-linux-x86_64.AppImage` |
| Debian / Ubuntu | `shellport-<versi>-linux-amd64.deb` |

Cek integritas unduhan dengan `SHA256SUMS.txt` (`shasum -a 256 -c SHA256SUMS.txt`).

### Catatan instalasi (installer belum di-sign)
- **macOS:** saat pertama dibuka akan muncul peringatan "tidak bisa diverifikasi". Buka
  **System Settings → Privacy & Security**, lalu klik **Open Anyway** untuk Shellport.
- **Windows:** SmartScreen menampilkan peringatan → klik **More info** → **Run anyway**.
- **Linux (AppImage):** `chmod +x shellport-*.AppImage` lalu jalankan.

### Batasan yang diketahui
- Belum ada sync otomatis antar perangkat (gunakan export/import), auto-update, atau code signing.
- Jump host maksimal 1 level; koneksi SFTP yang putus perlu dibuka ulang.
