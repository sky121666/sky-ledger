#!/bin/sh
set -eu

once=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --once) once=1; shift ;;
    -h|--help)
      echo "用法：$0 [--once]"
      exit 0
      ;;
    *)
      echo "未知参数：$1" >&2
      exit 2
      ;;
  esac
done

pg_host=${PGHOST:-postgres}
pg_port=${PGPORT:-5432}
pg_user=${PGUSER:-ledger}
pg_db=${PGDATABASE:-ledger}
backup_enabled=$(printf '%s' "${LEDGER_BACKUP_ENABLED:-true}" | tr '[:upper:]' '[:lower:]')
backup_dir=${LEDGER_BACKUP_DIR:-/backups}
backup_at=${LEDGER_BACKUP_AT:-03:15}
backup_keep=${LEDGER_BACKUP_KEEP:-14}
backup_on_start=$(printf '%s' "${LEDGER_BACKUP_ON_START:-false}" | tr '[:upper:]' '[:lower:]')

case "$backup_keep" in
  *[!0-9]*|'') echo "无效的 LEDGER_BACKUP_KEEP：${backup_keep}" >&2; exit 2 ;;
esac

case "$backup_at" in
  [0-9][0-9]:[0-9][0-9])
    target_hour=${backup_at%:*}
    target_min=${backup_at#*:}
    target_hour=$((10#$target_hour))
    target_min=$((10#$target_min))
    if [ "$target_hour" -gt 23 ] || [ "$target_min" -gt 59 ]; then
      echo "无效的 LEDGER_BACKUP_AT：${backup_at}（需 HH:MM 00:00-23:59）" >&2
      exit 2
    fi
    ;;
  *)
    echo "无效的 LEDGER_BACKUP_AT：${backup_at}（需 HH:MM）" >&2
    exit 2
    ;;
esac

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{ print $1 }'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{ print $1 }'
  else
    echo "缺少 sha256sum 或 shasum" >&2
    return 1
  fi
}

wait_for_pg() {
  i=0
  while [ "$i" -lt 30 ]; do
    if pg_isready -h "$pg_host" -p "$pg_port" -U "$pg_user" -d "$pg_db" >/dev/null 2>&1; then
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  echo "等待 PostgreSQL 就绪超时（${pg_host}:${pg_port}/${pg_db}）" >&2
  return 1
}

prune_backups() {
  [ "$backup_keep" -gt 0 ] || return 0
  ls -1t "${backup_dir}"/ledger-*.dump 2>/dev/null | tail -n "+$((backup_keep + 1))" | while IFS= read -r old; do
    [ -n "$old" ] || continue
    rm -f "$old" "${old}.sha256"
  done
}

run_backup() {
  wait_for_pg
  mkdir -p "$backup_dir"
  stamp=$(date +%Y%m%d-%H%M%S)
  base="ledger-${stamp}.dump"
  target="${backup_dir}/${base}"
  tmp_dump="${target}.tmp.$$"
  tmp_sha="${target}.sha256.tmp.$$"
  trap 'rm -f "$tmp_dump" "$tmp_sha"' HUP INT TERM

  umask 077
  if ! pg_dump --format=custom --no-owner --no-acl -h "$pg_host" -p "$pg_port" -U "$pg_user" -d "$pg_db" >"$tmp_dump"; then
    rm -f "$tmp_dump" "$tmp_sha"
    trap - HUP INT TERM
    echo "pg_dump 执行失败" >&2
    return 1
  fi
  if ! pg_restore --list <"$tmp_dump" >/dev/null; then
    rm -f "$tmp_dump" "$tmp_sha"
    trap - HUP INT TERM
    echo "pg_restore --list 校验失败" >&2
    return 1
  fi
  digest=$(sha256_file "$tmp_dump")
  printf '%s  %s\n' "$digest" "$base" >"$tmp_sha"
  chmod 600 "$tmp_dump" "$tmp_sha"
  mv "$tmp_dump" "$target"
  mv "$tmp_sha" "${target}.sha256"
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$base" >"${backup_dir}/.last_backup_ok"
  chmod 600 "${backup_dir}/.last_backup_ok"
  trap - HUP INT TERM

  prune_backups
  printf '[backup] verified %s (sha256=%s, keep=%s)\n' "$target" "$digest" "$backup_keep"
}

seconds_until_next() {
  now_h=$((10#$(date +%H)))
  now_m=$((10#$(date +%M)))
  now_s=$((10#$(date +%S)))
  now_sec=$((now_h * 3600 + now_m * 60 + now_s))
  tgt_sec=$((target_hour * 3600 + target_min * 60))
  diff=$((tgt_sec - now_sec))
  if [ "$diff" -le 0 ]; then
    diff=$((diff + 86400))
  fi
  printf '%s' "$diff"
}

if [ "$once" -eq 1 ]; then
  run_backup
  exit 0
fi

wait_pid=""
stopping=0
stop_daemon() {
  stopping=1
  if [ -n "$wait_pid" ]; then
    kill "$wait_pid" 2>/dev/null || true
  fi
}
trap stop_daemon TERM INT

if [ "$backup_enabled" != "true" ] && [ "$backup_enabled" != "1" ] && [ "$backup_enabled" != "yes" ] && [ "$backup_enabled" != "on" ]; then
  echo "[backup] disabled (LEDGER_BACKUP_ENABLED=${LEDGER_BACKUP_ENABLED:-false}); standing by"
  while [ "$stopping" -eq 0 ]; do
    sleep 3600 &
    wait_pid=$!
    wait "$wait_pid" || true
  done
  exit 0
fi

echo "[backup] daemon started (schedule=${backup_at}, keep=${backup_keep}, dir=${backup_dir})"
if [ "$backup_on_start" = "true" ] || [ "$backup_on_start" = "1" ] || [ "$backup_on_start" = "yes" ] || [ "$backup_on_start" = "on" ]; then
  run_backup || echo "[backup] startup backup failed; continuing schedule" >&2
fi

while [ "$stopping" -eq 0 ]; do
  wait_sec=$(seconds_until_next)
  echo "[backup] next run in ${wait_sec}s (at ${backup_at})"
  sleep "$wait_sec" &
  wait_pid=$!
  wait "$wait_pid" || true
  wait_pid=""
  [ "$stopping" -eq 0 ] || break
  run_backup || echo "[backup] scheduled backup failed" >&2
done

echo "[backup] stopped gracefully"
