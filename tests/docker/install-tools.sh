#!/usr/bin/with-contenv bash
# Dijalankan saat container start (custom-cont-init.d): alat untuk uji terminal manual.
apk add --no-cache vim htop ncurses >/dev/null 2>&1 || echo "warning: gagal install vim/htop"
