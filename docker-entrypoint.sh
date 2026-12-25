#!/bin/sh
set -eu
umask 077
db_path="${LEDGER_DB_PATH:-/data/ledger.db}"
db_dir=$(dirname "$db_path")
mkdir -p /data
chown ledger:ledger /data
chmod 700 /data
case "$db_dir" in
    /|/tmp|/var/tmp|/data) ;;
    *)
        mkdir -p "$db_dir"
        chown ledger:ledger "$db_dir"
        chmod 700 "$db_dir"
        ;;
esac
chown_regular() {
    if [ -f "$1" ] && [ ! -L "$1" ]; then
        chown ledger:ledger "$1"
    fi
}
for suffix in "" -wal -shm -journal; do
    chown_regular "${db_path}${suffix}"
done
books_dir="${db_path}.books"
if [ -d "$books_dir" ] && [ ! -L "$books_dir" ]; then
    chown ledger:ledger "$books_dir"
    chmod 700 "$books_dir"
    for entry in "$books_dir"/*; do
        chown_regular "$entry"
    done
fi
exec su-exec ledger "$@"
