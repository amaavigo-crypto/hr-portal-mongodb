#!/usr/bin/env bash
# Staging deploy. The pipeline sends this file to the server over SSH ("bash -s"), so it runs BEFORE any code
# there is changed.
#
#   bash -s -- <commit>  < scripts/staging-deploy.sh
#
# It deploys into the folder the "hr-staging" PM2 app really runs from, not into a folder named in a secret.
# (A wrong DEPLOY_PATH once sent every staging deploy into the LIVE folder: GitHub showed success, staging never
# changed and the live site served test code.) It stops, changing nothing, if that folder cannot be trusted.

# Everything is inside main() so bash has read the whole file before any command can touch standard input.
main() {
  set -euo pipefail
  local commit="${1:?commit to deploy is missing}"
  local staging="${STAGING_APP:-hr-staging}" live="${LIVE_APP:-hr-portal}" port="${STAGING_PORT:-3001}"

  # Prints "<working folder><TAB><script>" of a PM2 app, or nothing if there is no such app.
  app_paths() {
    pm2 jlist | APP_NAME="$1" node -e '
      const text = require("fs").readFileSync(0, "utf8");
      const start = text.search(/\[\s*(\{|\])/); // PM2 may print notices before the list
      const app = JSON.parse(text.slice(start)).find((a) => a.name === process.env.APP_NAME);
      if (app) console.log(app.pm2_env.pm_cwd + "\t" + app.pm2_env.pm_exec_path);
    '
  }
  stop() { echo "STOPPED, nothing was changed: $*" >&2; exit 1; }

  local s_info l_info s_dir s_script l_dir s_real l_real
  s_info="$(app_paths "$staging")"
  l_info="$(app_paths "$live")"
  [ -n "$s_info" ] || stop "there is no PM2 app called $staging on this server."
  [ -n "$l_info" ] || stop "there is no PM2 app called $live, so the live folder cannot be ruled out."
  IFS=$'\t' read -r s_dir s_script <<<"$s_info"
  IFS=$'\t' read -r l_dir _ <<<"$l_info"

  s_real="$(cd "$s_dir" && pwd -P)" || stop "the staging folder $s_dir does not exist."
  l_real="$(cd "$l_dir" && pwd -P)" || stop "the live folder $l_dir does not exist."
  [ "$s_real" != "$l_real" ] || stop "$staging and $live run from the same folder ($s_real). Give staging its own folder."
  [ "$s_script" = "$s_dir/dist/server.cjs" ] || stop "$staging runs $s_script, not the build inside $s_dir."

  cd "$s_real"
  [ "$(git rev-parse --show-toplevel)" = "$s_real" ] || stop "$s_real is not the top folder of a git checkout."
  [ -f .env ] || stop "$s_real has no .env file."

  echo "Staging folder: $s_real (live folder, left alone: $l_real)"
  local prev
  prev="$(git rev-parse HEAD)"
  git fetch --quiet origin main
  git checkout -q -f -B main "$commit"
  PM2_APP="$staging" APP_PORT="$port" PREV_SHA="$prev" bash scripts/deploy.sh </dev/null

  # A health check alone passes even when an old copy is answering. The page served must be the one just built.
  local built served
  built="$(grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' dist/index.html | head -1)"
  served="$(curl -fsS --max-time 10 "http://127.0.0.1:${port}/login" | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' | head -1 || true)"
  [ -n "$built" ] && [ "$built" = "$served" ] || {
    echo "FAILED: port $port is serving '${served:-nothing}' but this deploy built '${built:-nothing}'." >&2
    exit 1
  }
  echo "Verified: port $port serves the new build ($built) of ${commit:0:7}."
}
main "$@"
