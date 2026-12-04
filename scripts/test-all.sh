#!/usr/bin/env bash
# Runs the whole suite against SQLite, Postgres and MySQL.
# Starts throw-away containers with Docker, runs `npm test`, then removes them.
#
# Already have databases running? Skip Docker and just export the URLs:
#   NRV_TEST_POSTGRES_URL=postgres://user:pass@host:5432/db NRV_TEST_MYSQL_URL=mysql://user:pass@host:3306/db npm test
# (the suite DROPS the nrv_* tables in those databases, so point it at a scratch database).
set -euo pipefail
cd "$(dirname "$0")/.."

if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running (or not reachable from this shell)." >&2
  echo "Start Docker, or export NRV_TEST_POSTGRES_URL / NRV_TEST_MYSQL_URL and run: npm test" >&2
  exit 2
fi

compose() { docker compose -f docker-compose.test.yml "$@"; }
trap 'compose down -v >/dev/null 2>&1 || true' EXIT

compose up -d --wait
export NRV_TEST_POSTGRES_URL="postgres://nrv:nrv@127.0.0.1:55432/nrv"
export NRV_TEST_MYSQL_URL="mysql://nrv:nrv@127.0.0.1:53306/nrv"
npm test
