#!/usr/bin/with-contenv bash
# Dijalankan saat container start (custom-cont-init.d), sebelum sshd berjalan.

# Alat untuk uji terminal manual.
apk add --no-cache vim htop ncurses >/dev/null 2>&1 || echo "warning: gagal install vim/htop"

CONF=/config/sshd/sshd_config
[ -f "$CONF" ] || exit 0

# OpenSSH >= 9.8 menolak sementara IP yang memicu crash/gagal login (PerSourcePenalties).
# Test reconnect sengaja mematikan proses sesi, jadi penalti dimatikan HANYA di server uji ini.
grep -q '^PerSourcePenalties' "$CONF" || echo 'PerSourcePenalties no' >> "$CONF"

# Port forwarding & jump host (ProxyJump) butuh TCP forwarding. Image ini mematikannya default.
sed -i 's/^AllowTcpForwarding.*/AllowTcpForwarding yes/' "$CONF"
grep -q '^AllowTcpForwarding' "$CONF" || echo 'AllowTcpForwarding yes' >> "$CONF"
