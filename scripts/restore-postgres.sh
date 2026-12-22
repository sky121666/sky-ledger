#!/bin/sh
set -eu

env_file=""
LEDGER_CLI_TARGET=""
. "$(dirname -- "$0")/postgres-compose.sh"

file=""
confirmed=0
stop_app=0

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
    --confirm) confirmed=1; shift ;;
    --stop-app) stop_app=1; shift ;;
    -h|--help)
      echo "用法：$0 BACKUP.dump --confirm [--stop-app] [--env-file PATH] [--target host:port/db]"
      exit 0
      ;;
    -*) pg_fail "未知参数，请使用 --help 查看用法。" ;;
    *)
      if [ -z "$file" ]; then
        file=$1
        shift
      else
        echo "参数过多，请使用 --help 查看用法。" >&2
        exit 2
      fi
      ;;
  esac
done

if [ -z "$file" ] || [ "$confirmed" -ne 1 ]; then
  echo "用法：$0 BACKUP.dump --confirm [--stop-app] [--env-file PATH] [--target host:port/db]" >&2
  exit 2
fi
if [ ! -f "$file" ]; then
  echo "备份文件不存在：${file}" >&2
  exit 2
fi

pg_deployed_config
pg_client list <"$file"
pg_preflight

was_running=0
restart_app_if_needed() {
  if [ "$was_running" -eq 1 ]; then
    was_running=0
    # Start only the inspected container. Never start a Compose dependency.
    docker start "$ledger_id" >/dev/null || {
      start_rc=$?
      echo 'ledger 应用重启失败，需手动检查服务状态。' >&2
      return "$start_rc"
    }
  fi
}
trap restart_app_if_needed EXIT
trap 'exit 1' HUP INT TERM

running_id=$(compose ps --status running -q ledger)
if [ -n "$running_id" ]; then
  [ "$running_id" = "$ledger_id" ] || pg_fail '预检后应用容器发生变化，已终止恢复。'
  if [ "$stop_app" -ne 1 ]; then
    echo "错误：ledger 应用容器仍在运行。请先执行 docker compose stop ledger，或追加 --stop-app。" >&2
    exit 1
  fi
  was_running=1
  docker stop "$ledger_id" >/dev/null
fi

restore_rc=0
if pg_client restore <"$file"; then
  :
else
  restore_rc=$?
fi

start_rc=0
restart_app_if_needed || start_rc=$?
trap - EXIT HUP INT TERM

if [ "$restore_rc" -ne 0 ]; then
  echo "PostgreSQL 恢复失败，请核对数据库状态，退出码：${restore_rc}" >&2
  exit "$restore_rc"
fi

if [ "$start_rc" -ne 0 ]; then
  echo 'PostgreSQL 已恢复，但 ledger 尚未成功启动。' >&2
  exit "$start_rc"
fi

echo 'PostgreSQL restore completed'
