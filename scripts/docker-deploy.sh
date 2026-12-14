#!/usr/bin/env bash
# Build and run this folder's copy in Docker. Run as the normal server user (not with sudo).
#   live:    bash scripts/docker-deploy.sh
#   staging: APP_NAME=hr-staging HOST_PORT=3001 bash scripts/docker-deploy.sh
# Add DISABLE_JOBS=true to run a test copy next to PM2 without sending reminders twice.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || { echo "No .env in $(pwd)" >&2; exit 1; }
[ "$(id -u)" != "0" ] || { echo "Run as the normal user, not root." >&2; exit 1; }

export APP_NAME="${APP_NAME:-hr-portal}"
export HOST_PORT="${HOST_PORT:-3000}"
export DISABLE_JOBS="${DISABLE_JOBS:-false}"
export APP_UID="$(id -u)" APP_GID="$(id -g)"
export APP_TAG="$(git rev-parse --short HEAD)"
export VITE_STAGING_FIREBASE_CONFIG="$(node --env-file=.env -p 'process.env.VITE_STAGING_FIREBASE_CONFIG || ""')"
mkdir -p data

# /dev/null stops Compose from re-reading .env with its own rules ($ signs, long JSON).
dc() { docker compose --env-file /dev/null "$@"; }

healthy() {
  for _ in $(seq 1 30); do
    curl -fsS --max-time 5 "http://127.0.0.1:${HOST_PORT}/api/health" 2>/dev/null | grep -q '"status":"ok"' && return 0
    sleep 2
  done
  return 1
}

running="$(dc ps -q app)"
prev=""
[ -z "$running" ] || prev="$(docker inspect --format '{{.Config.Image}}' "$running" | sed 's/.*://')"

dc build
if dc up -d --no-build && healthy; then
  echo "OK: ${APP_NAME} ${APP_TAG} on port ${HOST_PORT}"
  exit 0
fi

echo "FAILED. Last logs:" >&2
dc logs --tail 50 app >&2 || true
if [ -n "$prev" ] && [ "$prev" != "$APP_TAG" ]; then
  echo "Rolling back to ${prev}" >&2
  APP_TAG="$prev" dc up -d --no-build
fi
exit 1
