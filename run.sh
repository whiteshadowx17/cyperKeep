#!/usr/bin/env bash
# ---------------------------------------------------------------------------
#  Production launch wrapper for a VPS or server deployment.
#
#  Sets sensible defaults, then starts Keep.Cyper. Intended to be run from a
#  systemd unit or a process supervisor rather than by hand.
#
#    ./run.sh
#
#  Override anything by exporting it first:
#    PORT=8081 DATA_DIR=/var/lib/keepnet ./run.sh
# ---------------------------------------------------------------------------
set -euo pipefail

cd "$(dirname "$0")"

export PORT="${PORT:-3000}"
export HOST="${HOST:-0.0.0.0}"
export NODE_ENV=production

# Where the database and uploads live. Point this at a persistent volume
# on the VPS so notes survive a redeploy.
export KEEPNET_DATA_DIR="${DATA_DIR:-$PWD/data}"

# Install dependencies if they are missing (first boot on a fresh box).
if [ ! -d node_modules ]; then
  echo "Installing dependencies..."
  npm ci --omit=dev --no-audit --no-fund || npm install --omit=dev --no-audit --no-fund
fi

mkdir -p "$KEEPNET_DATA_DIR"

echo
echo "  Keep.Cyper starting"
echo "    port:     $PORT"
echo "    data dir: $KEEPNET_DATA_DIR"
if [ -n "${KEEPNET_PASSWORD:-}" ]; then
  echo "    auth:     enabled"
else
  echo "    auth:     DISABLED - set KEEPNET_PASSWORD before exposing this to the internet"
fi
echo

exec node server.js
