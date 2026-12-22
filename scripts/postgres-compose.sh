#!/bin/sh
# Host-side helpers. Let Compose handle its own interpolation, env files and
# project selection, including quotes and escaped password characters.
repo_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
. "$repo_dir/scripts/postgres-target.sh"

compose() {
  if [ -n "$env_file" ]; then
    docker compose --env-file "$env_file" -f "$repo_dir/docker-compose.yml" "$@"
  else
    (cd "$repo_dir" && docker compose -f docker-compose.yml "$@")
  fi
}

pg_deployed_config() {
  export LEDGER_CLI_TARGET
  ledger_id=$(compose ps -a -q ledger)
  fingerprint=
  if [ -n "$ledger_id" ]; then
    deployed=$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$ledger_id")
    fingerprint=$(printf '%s\n' "$deployed" | pg_config_hash)
    unset deployed
    [ -n "$fingerprint" ] || pg_fail '无法核对应用数据库配置。'
  fi
}

pg_client() {
  compose run --rm --no-deps -T --entrypoint /bin/sh -e LEDGER_CLI_TARGET postgres-backup \
    /usr/local/bin/postgres-target.sh "$1" "$fingerprint"
}

pg_preflight() {
  fingerprint=$(pg_client check)
  case "$fingerprint" in ''|*[!0-9a-f]*) pg_fail '数据库预检失败。' ;; esac
  [ "${#fingerprint}" -eq 64 ] || pg_fail '数据库预检失败。'
}
