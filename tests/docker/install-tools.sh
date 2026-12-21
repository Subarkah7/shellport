#!/usr/bin/with-contenv bash
# Dijalankan saat container start (custom-cont-init.d), sebelum sshd berjalan.

# Alat untuk uji terminal manual.
apk add --no-cache vim htop ncurses >/dev/null 2>&1 || echo "warning: gagal install vim/htop"

# OpenSSH >= 9.8 menolak sementara IP yang memicu crash/gagal login (PerSourcePenalties).
# Test reconnect sengaja mematikan proses sesi, jadi penalti dimatikan HANYA di server uji ini.
CONF=/config/sshd/sshd_config
if [ -f "$CONF" ] && ! grep -q '^PerSourcePenalties' "$CONF"; then
  echo 'PerSourcePenalties no' >> "$CONF"
fi
