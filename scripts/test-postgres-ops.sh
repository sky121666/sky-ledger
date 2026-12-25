#!/bin/sh
# No daemon or network required. All commands below run against stub clients.
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
cd "$sandbox"
mkdir scripts bin
cp "$root"/scripts/*.sh scripts/
cp "$root/docker-compose.yml" .
export PATH="$sandbox/bin:/usr/bin:/bin" OPS_TMP="$sandbox"
unset LEDGER_DB_DSN LEDGER_DB_DRIVER LEDGER_POSTGRES_PASSWORD LEDGER_BACKUP_TARGET
unset LEDGER_POSTGRES_HOST LEDGER_POSTGRES_PORT LEDGER_POSTGRES_USER LEDGER_POSTGRES_DB
unset LEDGER_POSTGRES_SSLMODE LEDGER_CLI_TARGET LEDGER_BACKUP_ENABLED LEDGER_BACKUP_ON_START
unset LEDGER_BACKUP_APP_DRIVER LEDGER_BACKUP_KEEP LEDGER_BACKUP_AT OPS_SIGNAL_PID
cat >bin/docker <<'MOCK'
#!/bin/sh
set -eu
printf '%s\n' "$*" >>"$OPS_TMP/docker.log"
if [ "$1" = inspect ]; then cat "$OPS_TMP/deployed"; exit 0; fi
case "$1" in
  start|stop)
    [ "$2" = abc ] || exit 92
    echo "$1" >>ops
    if [ "$1" = stop ] && [ -n "${OPS_SIGNAL_PID:-}" ]; then
      [ "$PPID" = "$OPS_SIGNAL_PID" ] || exit 93
      kill -TERM "$OPS_SIGNAL_PID"
      sleep 0.1
    fi
    if [ "$1" = start ] && [ -f start-fail ]; then exit 44; fi
    exit 0 ;;
esac
[ "$1" = compose ]; shift
file=.env
while [ "$#" -gt 0 ]; do
  case "$1" in
    --env-file) file=$2; shift 2 ;;
    -f) shift 2 ;;
    *) break ;;
  esac
done
case "$1" in
  ps)
    [ ! -f ps-fail ] || exit 33
    if [ -f deployed ]; then
      case "$*" in *--services*) echo ledger ;; *) echo abc ;; esac
    fi
    ;;
  stop|start)
    echo "$1" >>ops
    if [ "$1" = start ] && [ -f start-fail ]; then exit 44; fi
    ;;
  exec) # Previous implementation called pg_dump in the bundled service.
    shift 3
    exec "$@"
    ;;
  run)
    shift
    while [ "$1" != postgres-backup ]; do shift; done
    shift
    # Controlled, literal fixture values, never source shell code from a file.
    while IFS= read -r line; do
      case "$line" in LEDGER_*=*) export "$line" ;; esac
    done < "$file"
    export LEDGER_BACKUP_APP_DRIVER="${LEDGER_DB_DRIVER:-postgres}" LEDGER_DB_DRIVER=postgres
    script="scripts/${1##*/}"
    shift
    exec sh "$script" "$@"
    ;;
  *) exit 61 ;;
esac
MOCK
cat >bin/pg <<'MOCK'
#!/bin/sh
set -eu
cmd=${0##*/}
printf '%s %s\n' "$cmd" "$*" >>commands
case "$cmd" in
  pg_restore) if [ "$1" = --list ]; then echo list >>ops; grep -qx PGDUMP; exit; fi ;;
esac
printf '%s %s %s %s %s %s\n' "$cmd" "${PGHOST:-}" "${PGPORT:-}" "${PGUSER:-}" "${PGDATABASE:-}" "${PGSSLMODE:-}" >>ops
[ "${PGPASSWORD:-}" = 'test@:/?#%$= +!' ] || exit 35
case "$cmd" in
  psql) [ ! -f auth-fail ] || exit 32; echo 1 ;;
  pg_dump) echo PGDUMP ;;
  pg_restore) cat >/dev/null; [ ! -f restore-fail ] || exit 39 ;;
esac
MOCK
chmod +x bin/*
for cmd in psql pg_dump pg_restore pg_isready; do ln -s pg "bin/$cmd"; done
cat >.env <<'CONFIG'
LEDGER_DB_DRIVER=postgres
LEDGER_POSTGRES_HOST=postgres
LEDGER_POSTGRES_PORT=5432
LEDGER_POSTGRES_DB=ledger
LEDGER_POSTGRES_USER=ledger
LEDGER_POSTGRES_PASSWORD=test@:/?#%$= +!
LEDGER_POSTGRES_SSLMODE=disable
CONFIG
sed 's/HOST=postgres/HOST=ext.example/;s/PORT=5432/PORT=6432/' .env >"external env"
echo PGDUMP >archive
reject() {
  : >ops
  if "$@" >>out 2>&1; then echo "Unexpected success: $1" >&2; exit 1; fi
  if grep -Eq '^(stop|start|pg_restore|pg_dump)' ops; then echo "Unsafe operation: $1" >&2; exit 1; fi
}
backup() { sh scripts/backup-postgres.sh "$@"; }
restore() { sh scripts/restore-postgres.sh archive --confirm --stop-app "$@"; }
daemon() { LEDGER_BACKUP_DIR="$sandbox/backups" sh scripts/backup-postgres-daemon.sh --once; }
target=ext.example:6432/ledger
cp .env builtin
cp "external env" .env
reject backup rejected.dump
grep -q 'LEDGER_BACKUP_TARGET' out
reject restore
reject restore --target postgres:5432/ledger
reject restore --target postgres:5432/ledger --target "$target"
[ ! -e rejected.dump ]
cp builtin .env
backup internal.dump >>out
grep -qx 'pg_dump postgres 5432 ledger ledger disable' ops
mkdir -p prune-dir
echo PGDUMP >prune-dir/ledger-20260101-000001.dump
echo HASH >prune-dir/ledger-20260101-000001.dump.sha256
touch -t 202601010001 prune-dir/ledger-20260101-000001.dump
backup prune-dir/ledger-20260102-000001.dump --keep 1 >>out
[ ! -e prune-dir/ledger-20260101-000001.dump ]
[ ! -e prune-dir/ledger-20260101-000001.dump.sha256 ]
[ -f prune-dir/ledger-20260102-000001.dump ]
backup --env-file "external env" --target "$target" external.dump >>out
grep -qx 'pg_dump ext.example 6432 ledger ledger disable' ops
cp "external env" deployed
reject restore
reject restore --env-file "external env"
echo "LEDGER_BACKUP_TARGET=$target" >>"external env"
reject sh scripts/restore-postgres.sh archive --env-file "external env" --confirm
reject sh scripts/restore-postgres.sh archive --env-file "external env" --stop-app
reject restore --env-file "external env" --target postgres:5432/ledger
touch auth-fail
reject restore --env-file "external env"
rm auth-fail
echo BAD >archive
reject restore --env-file "external env"
echo PGDUMP >archive
touch ps-fail
reject restore --env-file "external env"
rm ps-fail
: >ops
restore --env-file "external env" >>out
[ "$(awk '{print $1}' ops | tr '\n' ' ')" = 'list psql stop pg_restore start ' ]
for failures in restore-fail start-fail 'restore-fail start-fail'; do
  for failure in $failures; do touch "$failure"; done
  rc=0
  restore --env-file "external env" >>out 2>&1 || rc=$?
  [ "$(tail -1 ops)" = start ]
  [ "$rc" -ne 0 ] || { echo 'Restart failure was swallowed' >&2; exit 1; }
  if [ -f restore-fail ] && [ "$rc" -ne 39 ]; then echo "Lost restore exit code: $rc" >&2; exit 1; fi
  if [ "$failures" = start-fail ]; then [ "$rc" -eq 44 ]; fi
  if [ -f start-fail ]; then grep -q '重启失败' out; fi
  rm -f start-fail restore-fail
done
grep -qx 'start abc' docker.log
: >ops
if sh -c 'export OPS_SIGNAL_PID=$$; exec sh scripts/restore-postgres.sh archive --confirm --stop-app --env-file "external env"' >>out 2>&1; then
  echo 'Restore ignored TERM during stop' >&2
  exit 1
fi
[ "$(awk '{print $1}' ops | tr '\n' ' ')" = 'list psql stop start ' ]
rm deployed
sed 's/DRIVER=postgres/DRIVER=sqlite/' builtin >stale.env
reject restore --env-file stale.env
reject backup --env-file stale.env stale.dump
dsn='postgresql://test%40role:test%40%3A%2F%3F%23%25%24%3D%20+!@db.example:5440/acct%20one?sslmode=require'
export LEDGER_DB_DSN="$dsn"
reject daemon
export LEDGER_BACKUP_TARGET='db.example:5440/acct one'
backup --env-file builtin dsn.dump >>out
restore --env-file builtin >>out
grep -qx 'pg_restore db.example 5440 test@role acct one require' ops
sh scripts/postgres-target.sh health
daemon >>out
grep -qx 'pg_dump db.example 5440 test@role acct one require' ops
test -s backups/.last_backup_ok
for suffix in '&host=postgres' '&port=5432' '&sslmode=disable' '#bad'; do
  LEDGER_DB_DSN="$dsn$suffix" reject daemon
done
LEDGER_DB_DSN="postgres://u:p%00@db.example:5440/acct%20one" reject daemon
LEDGER_DB_DSN="postgres://u:p%GG@db.example:5440/acct%20one" reject daemon
LEDGER_DB_DSN="postgres://u:p@db.example:5440/host%3Dpostgres" reject daemon
LEDGER_DB_DSN="postgres://test:test%40%3A%2F%3F%23%25%24%3D%20+!@[::1]/db" \
  LEDGER_BACKUP_TARGET='[::1]:5432/db' sh scripts/postgres-target.sh health
grep -qx 'psql ::1 5432 test db prefer' ops
if grep -E 'test@:/|test%40%3A' out commands docker.log; then exit 1; fi
unset LEDGER_DB_DSN LEDGER_BACKUP_TARGET
sh scripts/setup.sh -y --driver sqlite --env-file sqlite.env >>out
grep -q '^LEDGER_DB_DRIVER=sqlite$' sqlite.env
grep -Eq '^LEDGER_POSTGRES_PASSWORD=[a-f0-9]{64}$' sqlite.env
grep -E '^LEDGER_(ENCRYPTION_KEY|JWT_SECRET)=' sqlite.env >keys
sed 's/^LEDGER_POSTGRES_PASSWORD=.*/LEDGER_POSTGRES_PASSWORD=/' sqlite.env >old.env
sh scripts/setup.sh --prepare-postgres --env-file old.env >>out
grep -q '^LEDGER_DB_DRIVER=postgres$' old.env
grep -Eq '^LEDGER_POSTGRES_PASSWORD=[a-f0-9]{64}$' old.env
grep -E '^LEDGER_(ENCRYPTION_KEY|JWT_SECRET)=' old.env | cmp keys -
sed 's/^LEDGER_POSTGRES_PASSWORD=.*/LEDGER_POSTGRES_PASSWORD=preserved/' sqlite.env >existing.env
sh scripts/setup.sh --prepare-postgres --env-file existing.env >>out
grep -q '^LEDGER_POSTGRES_PASSWORD=preserved$' existing.env
cp existing.env prev
reject sh scripts/setup.sh --prepare-postgres --env-file existing.env
cmp prev existing.env
cp sqlite.env dup.env
echo 'LEDGER_POSTGRES_PASSWORD=' >>dup.env
cp dup.env prev
reject sh scripts/setup.sh --prepare-postgres --env-file dup.env
cmp prev dup.env
echo 'PostgreSQL ops checks passed (mock clients)'
