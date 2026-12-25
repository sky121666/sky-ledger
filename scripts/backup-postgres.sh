#!/bin/sh
set -eu

env_file=""
LEDGER_CLI_TARGET=""
. "$(dirname -- "$0")/postgres-compose.sh"

output=""
keep=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --env-file)
      [ -z "$env_file" ] || pg_fail '请只指定一个 --env-file。'
      [ "$#" -ge 2 ] && [ -f "$2" ] || pg_fail '--env-file 需要现有配置文件。'
      env_file=$2
      shift 2 ;;
    --target)
      [ -z "$LEDGER_CLI_TARGET" ] || pg_fail '请只指定一个 --target。'
      [ "$#" -ge 2 ] && [ -n "$2" ] || pg_fail '--target 需要 host:port/db。'
      LEDGER_CLI_TARGET=$2
      shift 2 ;;
    --keep)
      [ "$#" -ge 2 ] || { echo "参数 --keep 需要一个非负整数" >&2; exit 2; }
      keep=$2
      shift 2
      ;;
    -h|--help)
      echo "用法：$0 [输出路径.dump] [--keep N] [--env-file PATH] [--target host:port/db]"
      exit 0
      ;;
    -*) pg_fail "未知参数，请使用 --help 查看用法。" ;;
    *)
      if [ -z "$output" ]; then
        output=$1
        shift
      else
        echo "参数过多，请使用 --help 查看用法。" >&2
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

pg_deployed_config
pg_preflight

[ -n "$output" ] || output="${repo_dir}/backups/ledger-$(date +%Y%m%d-%H%M%S).dump"
out_dir=$(dirname "$output")
umask 077
mkdir -p "$out_dir"
tmp_out=$(mktemp "${output}.tmp.XXXXXX")
trap 'rm -f "$tmp_out"' EXIT HUP INT TERM

pg_client dump >"$tmp_out"
pg_client list <"$tmp_out"
chmod 600 "$tmp_out"
mv "$tmp_out" "$output"
trap - EXIT HUP INT TERM

if [ -n "$keep" ] && [ "$keep" -gt 0 ]; then
  ls -1t "${out_dir}"/ledger-*.dump 2>/dev/null | tail -n "+$((keep + 1))" | while IFS= read -r old; do
    [ -n "$old" ] && rm -f "$old" "${old}.sha256"
  done
fi

printf 'PostgreSQL backup verified and written to %s\n' "$output"
