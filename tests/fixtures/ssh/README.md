# Test-only SSH keys

`test_ed25519` hanya dipakai untuk server uji Docker di `localhost:2222`
(lihat `docker-compose.test.yml`). JANGAN dipakai di server sungguhan.

`test_ed25519_enc` adalah key yang sama, dienkripsi dengan passphrase `fixture-pass`
(untuk menguji import key ber-passphrase).
