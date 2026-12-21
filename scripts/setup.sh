#!/bin/sh
set -eu

driver=""
env_file=".env"
port="8088"
tz="Asia/Shanghai"
pg_db="ledger"
pg_user="ledger"
require_https="false"
force=0
interactive=1

usage() {
  cat <<'EOF'
用法：scripts/setup.sh [选项]
  --driver postgres|sqlite  数据库模式（默认 postgres）
  --env-file PATH           输出环境变量文件路径（默认 .env）
  --port PORT               宿主机访问端口（默认 8088）
  --tz TZ                   时区（默认 Asia/Shanghai）
  --pg-db NAME              PostgreSQL 数据库名（默认 ledger）
  --pg-user NAME            PostgreSQL 用户名（默认 ledger）
  --require-https           强制启用 HTTPS（仅放行本机 /api/v1/health）
  --force                   允许覆盖已存在的目标文件
  -y, --non-interactive     非交互模式，直接按参数生成
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --driver) [ "$#" -ge 2 ] || { echo "参数 --driver 缺少值" >&2; exit 2; }; driver=$2; shift 2 ;;
    --env-file) [ "$#" -ge 2 ] || { echo "参数 --env-file 缺少值" >&2; exit 2; }; env_file=$2; shift 2 ;;
    --port) [ "$#" -ge 2 ] || { echo "参数 --port 缺少值" >&2; exit 2; }; port=$2; shift 2 ;;
    --tz) [ "$#" -ge 2 ] || { echo "参数 --tz 缺少值" >&2; exit 2; }; tz=$2; shift 2 ;;
    --pg-db) [ "$#" -ge 2 ] || { echo "参数 --pg-db 缺少值" >&2; exit 2; }; pg_db=$2; shift 2 ;;
    --pg-user) [ "$#" -ge 2 ] || { echo "参数 --pg-user 缺少值" >&2; exit 2; }; pg_user=$2; shift 2 ;;
    --require-https) require_https="true"; shift ;;
    --force) force=1; shift ;;
    -y|--non-interactive) interactive=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "未知参数：$1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ "$interactive" -eq 1 ] && [ -z "$driver" ]; then
  if [ -t 0 ]; then
    printf '选择数据库模式 [1] PostgreSQL 18（推荐）  [2] SQLite 单机 [1]: '
    read -r choice || choice="1"
    case "$choice" in
      2|sqlite) driver="sqlite" ;;
      *) driver="postgres" ;;
    esac
    printf '宿主机访问端口 [%s]: ' "$port"
    read -r input_port || true
    [ -n "${input_port:-}" ] && port=$input_port
    printf '时区 [%s]: ' "$tz"
    read -r input_tz || true
    [ -n "${input_tz:-}" ] && tz=$input_tz
  else
    driver="postgres"
  fi
fi

[ -z "$driver" ] && driver="postgres"
case "$driver" in
  postgres|sqlite) ;;
  *) echo "无效的 --driver 值：$driver（仅支持 postgres 或 sqlite）" >&2; exit 2 ;;
esac

if [ -e "$env_file" ] && [ "$force" -ne 1 ]; then
  echo "目标文件已存在：$env_file（如需覆盖请先备份并添加 --force）" >&2
  exit 1
fi

rand_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  elif [ -r /dev/urandom ]; then
    od -An -tx1 -N32 /dev/urandom | tr -d ' \n'
  else
    echo "缺少 openssl 或 /dev/urandom，无法生成安全随机密钥" >&2
    exit 1
  fi
}

jwt_secret=$(rand_hex)
enc_key=$(rand_hex)
pg_password=""
if [ "$driver" = "postgres" ]; then
  pg_password=$(rand_hex)
fi

dir=$(dirname "$env_file")
mkdir -p "$dir"
tmp_file="${env_file}.tmp.$$"
trap 'rm -f "$tmp_file"' EXIT HUP INT TERM

umask 077
cat >"$tmp_file" <<EOF
# 由 scripts/setup.sh 生成，请妥善保管并勿提交至 Git
LEDGER_PORT=8080
LEDGER_HOST_PORT=${port}
LEDGER_MODE=release
TZ=${tz}
LEDGER_DB_DRIVER=${driver}
LEDGER_DB_DSN=
LEDGER_DB_PATH=/data/ledger.db
LEDGER_WEB_DIST=/app/web
LEDGER_JWT_SECRET=${jwt_secret}
LEDGER_ENCRYPTION_KEY=${enc_key}
LEDGER_TRUSTED_PROXIES=127.0.0.1/32,::1/128
LEDGER_POSTGRES_HOST=postgres
LEDGER_POSTGRES_PORT=5432
LEDGER_POSTGRES_DB=${pg_db}
LEDGER_POSTGRES_USER=${pg_user}
LEDGER_POSTGRES_PASSWORD=${pg_password}
LEDGER_POSTGRES_SSLMODE=disable
LEDGER_CORS_ORIGINS=tauri://localhost,http://tauri.localhost,https://tauri.localhost,capacitor://localhost,https://localhost,http://localhost,http://localhost:*,http://127.0.0.1:*
LEDGER_TLS_CERT_FILE=
LEDGER_TLS_KEY_FILE=
LEDGER_REQUIRE_PRODUCTION_SECURITY=true
LEDGER_REQUIRE_HTTPS=${require_https}
LEDGER_BACKUP_ENABLED=true
LEDGER_BACKUP_DIR=./backups
LEDGER_BACKUP_AT=03:15
LEDGER_BACKUP_KEEP=14
LEDGER_BACKUP_ON_START=false
EOF
chmod 600 "$tmp_file"
mv "$tmp_file" "$env_file"
trap - EXIT HUP INT TERM

echo "已生成配置文件：${env_file}（权限 0600，模式：${driver}）"
if [ "$driver" = "postgres" ]; then
  echo "下一步：docker compose up -d --build"
else
  echo "下一步：docker compose -f docker-compose.sqlite.yml up -d --build"
fi
echo "启动后打开 http://localhost:${port} 完成 3 步 Web 安装向导。"
