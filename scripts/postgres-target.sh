#!/bin/sh
# Shared by the sidecar, healthcheck and one-shot Compose clients.
set -eu

pg_fail() { echo "$1" >&2; exit 2; }

pg_config_hash() {
  # Compare only the app's database settings. Neither passwords nor URLs go
  # into command arguments, output or temporary files.
  LC_ALL=C grep -E '^LEDGER_(DB_(DRIVER|DSN)|POSTGRES_(HOST|PORT|DB|USER|PASSWORD|SSLMODE))=' |
    LC_ALL=C sort | {
      if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi
    } | awk '{ print $1 }'
}

pg_decode() {
  # BusyBox awk has no strtonum. Decode URL octets, keeping literal '+'.
  printf '%s\n' "$1" | LC_ALL=C awk '
    BEGIN { hex = "0123456789abcdef" }
    {
      while ((i = index($0, "%"))) {
        a = index(hex, tolower(substr($0, i+1, 1))) - 1
        b = index(hex, tolower(substr($0, i+2, 1))) - 1
        n = a*16+b
        if (i+2 > length($0) || a < 0 || b < 0 || n < 32 || n == 127) exit 2
        printf "%s%c", substr($0, 1, i-1), n
        $0 = substr($0, i+3)
      }
      printf "%s", $0
    }'
}

pg_invalid_url() {
  pg_fail 'LEDGER_DB_DSN 必须是明确的 postgres[ql]://user:password@host[:port]/db[?sslmode=...]，请编码特殊字符，或改用 LEDGER_POSTGRES_*。'
}

pg_parse_url() {
  case "$LEDGER_DB_DSN" in
    *[[:space:]]*|*'#'*) pg_invalid_url ;;
    postgres://*|postgresql://*) url=${LEDGER_DB_DSN#*://} ;;
    *) pg_invalid_url ;;
  esac
  PGSSLMODE=prefer
  case "$url" in
    *'?'*)
      query=${url#*\?}
      url=${url%%\?*}
      # Reject host, port, user, dbname, service and other overrides.
      case "$query" in sslmode=*) PGSSLMODE=${query#sslmode=} ;; *) pg_invalid_url ;; esac
      ;;
  esac
  case "$url" in *@*/*) ;; *) pg_invalid_url ;; esac
  authority=${url%%/*}
  case "$authority" in *@*) ;; *) pg_invalid_url ;; esac
  userinfo=${authority%@*}
  address=${authority##*@}
  case "$userinfo" in *@*) pg_invalid_url ;; *:*) ;; *) pg_invalid_url ;; esac
  PGUSER=$(pg_decode "${userinfo%%:*}") || pg_invalid_url
  PGPASSWORD=$(pg_decode "${userinfo#*:}") || pg_invalid_url
  PGDATABASE=$(pg_decode "${url#*/}") || pg_invalid_url
  PGPORT=5432
  case "$address" in
    \[*\]:*) PGHOST=${address%:*}; PGPORT=${address##*:} ;;
    \[*\]) PGHOST=$address ;;
    *:*) PGHOST=${address%:*}; PGPORT=${address##*:} ;;
    *) PGHOST=$address ;;
  esac
  case "$PGHOST" in
    \[*\]) PGHOST=${PGHOST#\[}; PGHOST=${PGHOST%\]} ;;
    *:*) pg_invalid_url ;;
  esac
}

pg_resolve() {
  if [ "${LEDGER_DB_DRIVER:-postgres}" != postgres ] || [ "${LEDGER_BACKUP_APP_DRIVER:-postgres}" != postgres ]; then
    pg_fail 'LEDGER_DB_DRIVER 必须为 postgres。SQLite 迁移请先按部署指南执行 setup.sh --prepare-postgres。'
  fi
  if [ -n "${LEDGER_DB_DSN:-}" ]; then
    pg_parse_url
  else
    PGHOST=${LEDGER_POSTGRES_HOST:-}
    PGPORT=${LEDGER_POSTGRES_PORT:-5432}
    PGUSER=${LEDGER_POSTGRES_USER:-ledger}
    PGDATABASE=${LEDGER_POSTGRES_DB:-ledger}
    PGPASSWORD=${LEDGER_POSTGRES_PASSWORD:-}
    PGSSLMODE=${LEDGER_POSTGRES_SSLMODE:-disable}
  fi
  case "$PGHOST" in ''|*[!a-zA-Z0-9._:-]*) pg_fail '请明确配置一个 PostgreSQL 主机。' ;; esac
  case "$PGPORT" in ''|*[!0-9]*|0*|??????*) pg_fail 'PostgreSQL 端口无效。' ;; esac
  [ "$PGPORT" -le 65535 ] || pg_fail 'PostgreSQL 端口无效。'
  case "$PGSSLMODE" in
    disable|allow|prefer|require|verify-ca|verify-full) ;;
    *) pg_fail 'sslmode 无效或 DSN 含不支持的参数。' ;;
  esac
  # pg_restore interprets strings containing '=' or a URI as connection strings.
  case "$PGDATABASE" in ''|*=*|*://*|/*) pg_fail 'PostgreSQL 数据库名无效。' ;; esac
  [ -n "$PGUSER" ] && [ -n "$PGPASSWORD" ] || pg_fail '请明确配置 PostgreSQL 用户及密码。'
  case "$PGHOST" in *:*) host="[$PGHOST]" ;; *) host=$PGHOST ;; esac
  expected="$host:$PGPORT/$PGDATABASE"
  for requested in "${LEDGER_BACKUP_TARGET:-}" "${LEDGER_CLI_TARGET:-}"; do
    if [ -n "$requested" ] && [ "$requested" != "$expected" ]; then
      pg_fail '备份目标与应用连接不一致，请核对 LEDGER_BACKUP_TARGET 和 --target。'
    fi
  done
  if [ "$PGHOST:$PGPORT" != postgres:5432 ] && [ -z "${LEDGER_BACKUP_TARGET:-}${LEDGER_CLI_TARGET:-}" ]; then
    pg_fail '外部数据库须显式设置 LEDGER_BACKUP_TARGET=host:port/db 或指定 --target host:port/db。'
  fi
  unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
  export PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD PGSSLMODE PGCONNECT_TIMEOUT=10
}

pg_probe() {
  psql -X -w -qAt -v ON_ERROR_STOP=1 -c 'SELECT 1' >/dev/null
}

pg_backup_enabled() {
  case "$(printf '%s' "${LEDGER_BACKUP_ENABLED:-true}" | tr '[:upper:]' '[:lower:]')" in
    true|1|yes|on) return 0 ;;
    *) return 1 ;;
  esac
}

if [ "${0##*/}" = postgres-target.sh ]; then
  if [ "${1:-}" = health ] && ! pg_backup_enabled; then exit 0; fi
  pg_resolve
  fingerprint=$(env | pg_config_hash)
  [ -n "$fingerprint" ] || pg_fail '无法核对数据库配置。'
  if [ -n "${2:-}" ] && [ "$fingerprint" != "$2" ]; then
    pg_fail 'Compose 与已部署应用的数据库配置不一致或预检后发生变更。请核对 --env-file 和应用容器配置。'
  fi
  case "${1:-}" in
    health) pg_probe ;;
    check) pg_probe; printf '%s\n' "$fingerprint" ;;
    list) pg_restore --list >/dev/null ;;
    dump) pg_dump -w --format=custom --no-owner --no-acl ;;
    restore) pg_restore -w --single-transaction --exit-on-error --clean --if-exists --no-owner --no-acl -d "$PGDATABASE" ;;
    *) exit 2 ;;
  esac
fi
