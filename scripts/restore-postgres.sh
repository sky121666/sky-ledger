#!/bin/sh
set -eu

file=""
confirmed=0
stop_app=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --confirm) confirmed=1; shift ;;
    --stop-app) stop_app=1; shift ;;
    -h|--help)
      echo "用法：$0 BACKUP.dump --confirm [--stop-app]"
      exit 0
      ;;
    *)
      if [ -z "$file" ]; then
        file=$1
        shift
      else
        echo "未知参数：$1" >&2
        exit 2
      fi
      ;;
  esac
done

if [ -z "$file" ] || [ "$confirmed" -ne 1 ]; then
  echo "用法：$0 BACKUP.dump --confirm [--stop-app]" >&2
  exit 2
fi
if [ ! -f "$file" ]; then
  echo "备份文件不存在：${file}" >&2
  exit 2
fi

read_env_value() {
  key=$1
  envfile=".env"
  [ -f "$envfile" ] || return 0
  awk -F= -v k="$key" '$1 == k { sub(/^[^=]*=/, ""); print; exit }' "$envfile"
}

if [ -z "${LEDGER_POSTGRES_USER:-}" ]; then
  LEDGER_POSTGRES_USER=$(read_env_value LEDGER_POSTGRES_USER)
fi
if [ -z "${LEDGER_POSTGRES_DB:-}" ]; then
  LEDGER_POSTGRES_DB=$(read_env_value LEDGER_POSTGRES_DB)
fi
pg_user=${LEDGER_POSTGRES_USER:-ledger}
pg_db=${LEDGER_POSTGRES_DB:-ledger}

# Verify archive integrity before stopping the app or touching the live database.
docker compose exec -T postgres pg_restore --list <"$file" >/dev/null

was_running=0
if docker compose ps --status running --services 2>/dev/null | grep -qx 'ledger'; then
  if [ "$stop_app" -ne 1 ]; then
    echo "错误：ledger 应用容器仍在运行。请先执行 docker compose stop ledger，或追加 --stop-app。" >&2
    exit 1
  fi
  was_running=1
  docker compose stop ledger
fi

restore_rc=0
if ! docker compose exec -T postgres pg_restore \
  --single-transaction --exit-on-error --clean --if-exists --no-owner --no-acl \
  -U "$pg_user" \
  -d "$pg_db" <"$file"; then
  restore_rc=$?
fi

if [ "$was_running" -eq 1 ]; then
  docker compose start ledger
fi

if [ "$restore_rc" -ne 0 ]; then
  echo "PostgreSQL 恢复失败（已回滚），退出码：${restore_rc}" >&2
  exit "$restore_rc"
fi

echo 'PostgreSQL restore completed'
