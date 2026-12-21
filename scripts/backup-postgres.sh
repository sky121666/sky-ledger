#!/bin/sh
set -eu

output=""
keep=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --keep)
      [ "$#" -ge 2 ] || { echo "参数 --keep 需要一个非负整数" >&2; exit 2; }
      keep=$2
      shift 2
      ;;
    -h|--help)
      echo "用法：$0 [输出路径.dump] [--keep N]"
      exit 0
      ;;
    *)
      if [ -z "$output" ]; then
        output=$1
        shift
      else
        echo "未知参数：$1" >&2
        exit 2
      fi
      ;;
  esac
done

if [ -n "$keep" ]; then
  case "$keep" in
    *[!0-9]*|'') echo "无效的 --keep 数量：${keep}" >&2; exit 2 ;;
  esac
fi

repo_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
env_file="${repo_dir}/.env"

read_env_value() {
  key=$1
  [ -f "$env_file" ] || return 0
  val=$(awk -F= -v k="$key" '$1 == k { sub(/^[^=]*=/, ""); print; exit }' "$env_file" | tr -d '\r')
  case "$val" in
    \"*\") val=${val#\"}; val=${val%\"} ;;
    \'*\') val=${val#\'}; val=${val%\'} ;;
  esac
  printf '%s' "$val"
}

if [ -z "${LEDGER_POSTGRES_USER:-}" ]; then
  LEDGER_POSTGRES_USER=$(read_env_value LEDGER_POSTGRES_USER)
fi
if [ -z "${LEDGER_POSTGRES_DB:-}" ]; then
  LEDGER_POSTGRES_DB=$(read_env_value LEDGER_POSTGRES_DB)
fi
pg_user=${LEDGER_POSTGRES_USER:-ledger}
pg_db=${LEDGER_POSTGRES_DB:-ledger}

[ -n "$output" ] || output="${repo_dir}/backups/ledger-$(date +%Y%m%d-%H%M%S).dump"
out_dir=$(dirname "$output")
mkdir -p "$out_dir"
tmp_out="${output}.tmp.$$"
trap 'rm -f "$tmp_out"' EXIT HUP INT TERM

umask 077
docker compose -f "${repo_dir}/docker-compose.yml" exec -T postgres pg_dump \
  --format=custom --no-owner --no-acl \
  -U "$pg_user" \
  -d "$pg_db" >"$tmp_out"

docker compose -f "${repo_dir}/docker-compose.yml" exec -T postgres pg_restore --list <"$tmp_out" >/dev/null
chmod 600 "$tmp_out"
mv "$tmp_out" "$output"
trap - EXIT HUP INT TERM

if [ -n "$keep" ] && [ "$keep" -gt 0 ]; then
  ls -1t "${out_dir}"/ledger-*.dump 2>/dev/null | tail -n "+$((keep + 1))" | while IFS= read -r old; do
    [ -n "$old" ] && rm -f "$old"
  done
fi

printf 'PostgreSQL backup verified and written to %s\n' "$output"
