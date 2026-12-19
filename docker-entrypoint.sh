#!/bin/sh
set -eu
umask 077
mkdir -p /data
chown ledger:ledger /data
chmod 700 /data
for file in /data/ledger.db /data/ledger.db-wal /data/ledger.db-shm /data/ledger.db-journal; do
    if [ -f "$file" ] && [ ! -L "$file" ]; then
        chown ledger:ledger "$file"
    fi
done
exec su-exec ledger "$@"
