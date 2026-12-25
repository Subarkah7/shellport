# Format export vault Shellport (v1)

File `.shellport` dipakai untuk backup dan pindah perangkat (Settings › Backup & pindah perangkat).
Format ini juga dirancang sebagai **pondasi sync** di masa depan: payload yang sama bisa dikirim ke
folder cloud atau server tanpa server pernah bisa membaca isinya.

## Struktur file

JSON dengan header plaintext (tanpa metadata isi — jumlah host pun tidak terlihat):

```json
{
  "format": "shellport-vault-export",
  "version": 1,
  "kdf": { "name": "argon2id", "salt": "<base64 16 byte>", "memoryCost": 65536, "timeCost": 3, "parallelism": 1 },
  "cipher": "aes-256-gcm",
  "payload": "v1:<iv_b64>:<tag_b64>:<cipher_b64>"
}
```

- Kunci = Argon2id(password export, salt baru per file). **Bukan** kunci vault perangkat — tiap
  perangkat punya salt sendiri, jadi kunci vault tidak bisa dipindahkan.
- `payload` = AES-256-GCM (IV 12 byte acak, tag 16 byte) atas JSON payload di bawah. Tag GCM
  mendeteksi password salah maupun file yang diubah.
- File ditulis dengan mode `0600`. Versi lebih baru dari yang dikenal aplikasi ditolak.

## Payload (setelah didekripsi)

```text
{ schema: 1, exportedAt, app: { version },
  data: { groups[], keys[], hosts[], knownHosts[], forwards[], snippets[], settings | null } }
```

`keys[].syncEnabled` (sejak M11; tidak ada = `true`) menandai key "lokal saja" yang tidak ikut sync akun.
Data status sync per perangkat (`pending_refs`, tabel `sync_*`) tidak ikut export.

Rahasia (`hosts[].password`, `keys[].privateKey`, `keys[].passphrase`) berupa plaintext **hanya di
dalam ciphertext**; saat import langsung dienkripsi ulang dengan kunci vault perangkat tujuan.
Semua entitas memakai **id UUID yang sama di semua perangkat** — inilah kunci untuk sync.

## Aturan merge saat import

Semua perubahan dalam satu transaksi SQLite (gagal = tidak ada yang berubah).

| Entitas | Id sama sudah ada | Id baru |
| --- | --- | --- |
| grup, snippet, tunnel | diperbarui dari file | ditambahkan |
| host | diperbarui dari file | ditambahkan; **kecuali** alamat `user@host:port` sama dengan host lokal → dilewati, referensi (jump, tunnel) diarahkan ke host lokal |
| SSH key | diperbarui dari file | ditambahkan; **kecuali** fingerprint sama dengan key lokal → dilewati, host diarahkan ke key lokal |
| host key tepercaya | — | ditambahkan; fingerprint lokal yang **berbeda tidak pernah ditimpa** (keamanan) |
| settings | hanya bila pengguna mencentang "Terapkan juga settings" | |

## Arah ke sync & tiering

- **Sekarang (manual):** export/import file — cocok untuk tier gratis.
- **Berikutnya (sync folder):** tulis payload terenkripsi ke folder iCloud Drive/Dropbox dan gabungkan
  otomatis; butuh `updatedAt` + penanda hapus (tombstone) per entitas untuk resolusi konflik.
- **Server sync / tim:** server hanya menyimpan blob terenkripsi per entitas/perangkat (zero-knowledge);
  kandidat tier berbayar.
