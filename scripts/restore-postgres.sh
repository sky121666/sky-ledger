#!/bin/sh
set -eu

if [ "$#" -ne 2 ] || [ "$2" != "--confirm" ]; then
  echo "用法：$0 BACKUP.dump --confirm" >&2
  exit 2
fi
file=$1
if [ ! -f "$file" ]; then
  echo "备份文件不存在：$file" >&2
  exit 2
fi

docker compose exec -T postgres pg_restore \
  --clean --if-exists --no-owner --no-acl \
  -U "${LEDGER_POSTGRES_USER:-ledger}" \
  -d "${LEDGER_POSTGRES_DB:-ledger}" <"$file"

echo 'PostgreSQL restore completed'
