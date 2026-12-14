#!/usr/bin/env bash
# Live deploy (Docker). The pipeline checks out the new code in the live folder, then runs this.
# docker-deploy.sh builds, health-checks and goes back to the previous image if the new one fails.
set -euo pipefail
cd "$(dirname "$0")/.."

# Nginx sends hr.amaavigo.com to port 3102.
APP_NAME=hr-portal HOST_PORT=3102 DISABLE_JOBS=false bash scripts/docker-deploy.sh </dev/null

# Keep the three newest images, for rollback.
docker images hr-portal --format '{{.Tag}}' | tail -n +4 | while read -r tag; do docker rmi "hr-portal:$tag" >/dev/null 2>&1 || true; done
docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
