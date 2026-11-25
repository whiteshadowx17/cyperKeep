#!/usr/bin/env bash
# ---------------------------------------------------------------------------
#  Keep.Cyper launcher for macOS and Linux.
#  Installs dependencies on first run and starts the server.
# ---------------------------------------------------------------------------
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js was not found on your PATH."
  echo "Install it from https://nodejs.org/ and run this script again."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "First run - installing dependencies..."
  npm install --no-audit --no-fund
  echo
fi

PORT="${PORT:-3000}"

echo
echo "  Keep.Cyper - self-hosted notes"
echo "  --------------------------"
echo

# Open a browser on macOS; harmless no-op elsewhere.
if command -v open >/dev/null 2>&1 && [ "$(uname)" = "Darwin" ]; then
  (sleep 1 && open "http://localhost:${PORT}") &
elif command -v xdg-open >/dev/null 2>&1; then
  (sleep 1 && xdg-open "http://localhost:${PORT}") &
fi

exec npm start
