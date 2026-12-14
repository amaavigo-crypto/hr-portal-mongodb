#!/usr/bin/env bash
# Staging deploy (Docker). The pipeline sends this file to the server over SSH ("bash -s"), so it runs BEFORE any
# code there is changed.
#
#   bash -s -- <commit>  < scripts/staging-deploy.sh
#
# It deploys into the folder the running staging container was started from, not into a folder named in a secret,
# and stops, changing nothing, if that folder cannot be trusted.

# Everything is inside main() so bash has read the whole file before any command can touch standard input.
main() {
  set -euo pipefail
  local commit="${1:?commit to deploy is missing}"
  local app="${STAGING_APP:-hr-staging}" live="${LIVE_APP:-hr-portal}" port="${STAGING_PORT:-3101}"
  stop() { echo "STOPPED, nothing was changed: $*" >&2; exit 1; }

  local s_dir l_dir s_real l_real
  s_dir="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "${app}-app-1")" \
    || stop "there is no container called ${app}-app-1 on this server."
  # Live folder: from the live container; before live moved to Docker, from PM2.
  l_dir="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "${live}-app-1" 2>/dev/null || true)"
  if [ -z "$l_dir" ]; then
    l_dir="$(pm2 jlist | APP_NAME="$live" node -e '
      const text = require("fs").readFileSync(0, "utf8");
      const start = text.search(/\[\s*(\{|\])/); // PM2 may print notices before the list
      const found = JSON.parse(text.slice(start)).find((a) => a.name === process.env.APP_NAME);
      if (found) console.log(found.pm2_env.pm_cwd);
    ')"
  fi
  [ -n "$l_dir" ] || stop "there is no container or PM2 app for $live, so the live folder cannot be ruled out."

  s_real="$(cd "$s_dir" && pwd -P)" || stop "the staging folder $s_dir does not exist."
  l_real="$(cd "$l_dir" && pwd -P)" || stop "the live folder $l_dir does not exist."
  [ "$s_real" != "$l_real" ] || stop "staging and live use the same folder ($s_real). Give staging its own folder."

  cd "$s_real"
  [ "$(git rev-parse --show-toplevel)" = "$s_real" ] || stop "$s_real is not the top folder of a git checkout."
  [ -f .env ] || stop "$s_real has no .env file."

  echo "Staging folder: $s_real (live folder, left alone: $l_real)"
  git fetch --quiet origin main
  git checkout -q -f -B main "$commit"
  APP_NAME="$app" HOST_PORT="$port" bash scripts/docker-deploy.sh </dev/null

  # A health check alone passes even when an old copy is answering. The container must run this commit's image.
  local want got
  want="${app}:$(git rev-parse --short HEAD)"
  got="$(docker inspect --format '{{.Config.Image}}' "${app}-app-1")"
  [ "$got" = "$want" ] || { echo "FAILED: ${app}-app-1 runs $got, expected $want." >&2; exit 1; }
  echo "Verified: port $port runs $want."

  # Keep the three newest images (for rollback) and a week of build cache, so the disk does not fill up.
  docker images "$app" --format '{{.Tag}}' | tail -n +4 | while read -r tag; do docker rmi "$app:$tag" >/dev/null 2>&1 || true; done
  docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
}
main "$@"
