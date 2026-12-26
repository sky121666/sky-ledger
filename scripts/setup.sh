#!/bin/sh
set -eu

driver=""
env_file=".env"
port="8088"
tz="Asia/Shanghai"
pg_db="ledger"
pg_user="ledger"
require_https="false"
trusted_proxies="127.0.0.1/32,::1/128"
force=0
interactive=1
prepare_postgres=0

usage() {
  cat <<'EOF'
用法：scripts/setup.sh [选项]
  --driver postgres|sqlite  数据库模式（默认 postgres）
  --prepare-postgres        原地将已有 SQLite 配置切换到 PostgreSQL，保留密钥和已有密码
  --env-file PATH           输出环境变量文件路径（默认 .env）
  --port PORT               宿主机访问端口（默认 8088）
  --tz TZ                   时区（默认 Asia/Shanghai）
  --pg-db NAME              PostgreSQL 数据库名（默认 ledger）
  --pg-user NAME            PostgreSQL 用户名（默认 ledger）
  --require-https           强制启用 HTTPS（仅放行本机 /api/v1/health）
  --trusted-proxies CIDRS   允许传递 X-Forwarded-Proto 的反代网段（默认 127.0.0.1/32,::1/128）
  --force                   允许覆盖已存在的目标文件
  -y, --non-interactive     非交互模式，直接按参数生成
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --prepare-postgres) prepare_postgres=1; shift ;;
    --driver) [ "$#" -ge 2 ] || { echo "参数 --driver 缺少值" >&2; exit 2; }; driver=$2; shift 2 ;;
    --env-file) [ "$#" -ge 2 ] || { echo "参数 --env-file 缺少值" >&2; exit 2; }; env_file=$2; shift 2 ;;
    --port) [ "$#" -ge 2 ] || { echo "参数 --port 缺少值" >&2; exit 2; }; port=$2; shift 2 ;;
    --tz) [ "$#" -ge 2 ] || { echo "参数 --tz 缺少值" >&2; exit 2; }; tz=$2; shift 2 ;;
    --pg-db) [ "$#" -ge 2 ] || { echo "参数 --pg-db 缺少值" >&2; exit 2; }; pg_db=$2; shift 2 ;;
    --pg-user) [ "$#" -ge 2 ] || { echo "参数 --pg-user 缺少值" >&2; exit 2; }; pg_user=$2; shift 2 ;;
    --require-https) require_https="true"; shift ;;
    --trusted-proxies) [ "$#" -ge 2 ] || { echo "参数 --trusted-proxies 缺少值" >&2; exit 2; }; trusted_proxies=$2; shift 2 ;;
    --force) force=1; shift ;;
    -y|--non-interactive) interactive=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "未知参数：$1" >&2; usage >&2; exit 2 ;;
  esac
done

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

umask 077
if [ "$prepare_postgres" -eq 1 ]; then
  if [ ! -f "$env_file" ] || [ -L "$env_file" ] || [ "$force" -eq 1 ] || [ -n "$driver" ]; then
    echo '--prepare-postgres 需指定已有 SQLite 配置文件，不可与 --force 或 --driver 混用。' >&2
    exit 2
  fi
  tmp_file=$(mktemp "${env_file}.tmp.XXXXXX")
  trap 'rm -f "$tmp_file"' EXIT HUP INT TERM
  replacement=$(rand_hex)
  # Match the setup format only. Never source the env file or pass secrets in argv.
  if ! NEW_PG_PASSWORD="$replacement" awk '
    /^[[:space:]]*(export[[:space:]]+)?LEDGER_DB_DRIVER[[:space:]]*=/ {
      if (++drivers > 1 || $0 !~ /^LEDGER_DB_DRIVER=sqlite[[:space:]]*$/) exit 2
      print "LEDGER_DB_DRIVER=postgres"
      next
    }
    /^[[:space:]]*(export[[:space:]]+)?LEDGER_POSTGRES_PASSWORD[[:space:]]*=/ {
      if (++passwords > 1 || $0 !~ /^LEDGER_POSTGRES_PASSWORD=/) exit 2
      if ($0 ~ /^LEDGER_POSTGRES_PASSWORD=(""|\047\047)?[[:space:]]*$/) {
        print "LEDGER_POSTGRES_PASSWORD=" ENVIRON["NEW_PG_PASSWORD"]
        next
      }
    }
    { print }
    END {
      if (drivers != 1) exit 2
      if (!passwords) print "LEDGER_POSTGRES_PASSWORD=" ENVIRON["NEW_PG_PASSWORD"]
    }
  ' <"$env_file" >"$tmp_file"; then
    echo '配置不符合 setup.sh 的 SQLite 格式或存在重复键，保留原文件。' >&2
    exit 2
  fi
  mv "$tmp_file" "$env_file"
  trap - EXIT HUP INT TERM
  echo 'PostgreSQL 配置已准备好，未启动服务或迁移数据。请按部署指南预检、迁移并核对完成后再启动应用。'
  exit 0
fi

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
    printf '是否通过反向代理 / HTTPS 对外访问并强制 HTTPS？ [y/N]: '
    read -r input_https || true
    case "${input_https:-}" in
      y|Y|yes|YES)
        require_https="true"
        printf '反向代理可信网段 LEDGER_TRUSTED_PROXIES [%s]（如 Docker 网桥可加 172.16.0.0/12）: ' "$trusted_proxies"
        read -r input_proxies || true
        [ -n "${input_proxies:-}" ] && trusted_proxies=$input_proxies
        ;;
    esac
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

jwt_secret=$(rand_hex)
enc_key=$(rand_hex)
pg_password=$(rand_hex)

dir=$(dirname "$env_file")
mkdir -p "$dir"
tmp_file=$(mktemp "${env_file}.tmp.XXXXXX")
trap 'rm -f "$tmp_file"' EXIT HUP INT TERM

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
LEDGER_TRUSTED_PROXIES=${trusted_proxies}
LEDGER_POSTGRES_HOST=postgres
LEDGER_POSTGRES_PORT=5432
LEDGER_POSTGRES_DB=${pg_db}
LEDGER_POSTGRES_USER=${pg_user}
LEDGER_POSTGRES_PASSWORD=${pg_password}
LEDGER_POSTGRES_SSLMODE=disable
LEDGER_CORS_ORIGINS=mygo://localhost,http://mygo.localhost,https://mygo.localhost,tauri://localhost,http://tauri.localhost,https://tauri.localhost,capacitor://localhost,https://localhost,http://localhost,http://localhost:*,http://127.0.0.1:*
LEDGER_TLS_CERT_FILE=
LEDGER_TLS_KEY_FILE=
LEDGER_REQUIRE_PRODUCTION_SECURITY=true
LEDGER_REQUIRE_HTTPS=${require_https}
LEDGER_BACKUP_TARGET=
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
compose_env_flag=""
if [ "$env_file" != ".env" ]; then
  compose_env_flag="--env-file \"${env_file}\" "
fi
if [ "$driver" = "postgres" ]; then
  echo "下一步：docker compose ${compose_env_flag}up -d --build"
else
  echo "下一步：docker compose ${compose_env_flag}-f docker-compose.sqlite.yml up -d --build"
  echo "迁移前请先备份并停服，按部署指南执行 --prepare-postgres 和数据迁移。"
fi
echo "启动后打开 http://localhost:${port} 完成 3 步 Web 安装向导。"
