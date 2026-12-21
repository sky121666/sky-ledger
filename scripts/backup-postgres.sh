#!/bin/sh
set -eu

output=${1:-backups/ledger-$(date +%Y%m%d-%H%M%S).dump}
mkdir -p "$(dirname "$output")"
umask 077

docker compose exec -T postgres pg_dump \
  --format=custom --no-owner --no-acl \
  -U "${LEDGER_POSTGRES_USER:-ledger}" \
  -d "${LEDGER_POSTGRES_DB:-ledger}" >"$output"

printf 'PostgreSQL backup written to %s\n' "$output"
