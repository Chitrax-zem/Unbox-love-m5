#!/usr/bin/env bash
# Starts the test server (real handlers + in-memory stores) and runs the browser tests against it.
# Needs python3 + playwright + Chromium, and either project deps (npm install) or the offline tools used by tests/unit-offline.sh.
set -u -o pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
if [ -x "$ROOT/.venv-browser/Scripts/python.exe" ]; then
  PYTHON="$ROOT/.venv-browser/Scripts/python.exe"
else
  PYTHON="${PYTHON:-python3}"
fi
PORT="${PORT:-4173}"
node "$ROOT/scripts/sync-preview.mjs" >/dev/null || exit 1
if [ -x "$ROOT/node_modules/.bin/tsx" ]; then
  WORK="$ROOT"; TSX="$ROOT/node_modules/.bin/tsx"
else
  TOOLS="${NODE_TOOLS:-/opt/npm-tools/node_modules}"
  WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
  mkdir -p "$WORK/src" "$WORK/tests" "$WORK/public"
  cp -r "$ROOT/src/lib" "$WORK/src/lib"; cp -r "$ROOT/tests/unit" "$WORK/tests/unit"; cp -r "$ROOT/tests/helpers" "$WORK/tests/helpers"; cp -r "$ROOT/tests/frontend" "$WORK/tests/frontend"
  cp -r "$ROOT/public/preview" "$WORK/public/preview"; ln -s "$TOOLS" "$WORK/node_modules"
  TSX="$(command -v tsx || echo "$TOOLS/.bin/tsx")"
fi
( cd "$WORK" && PORT="$PORT" "$TSX" tests/frontend/server.ts ) > "${TMPDIR:-/tmp}/ul-frontend-server.log" 2>&1 &
SRV=$!; trap 'kill $SRV 2>/dev/null; [ "$WORK" != "$ROOT" ] && rm -rf "$WORK"' EXIT
for i in $(seq 1 60); do grep -q READY "${TMPDIR:-/tmp}/ul-frontend-server.log" 2>/dev/null && break; sleep 0.5; done
grep -q READY "${TMPDIR:-/tmp}/ul-frontend-server.log" || { echo "test server did not start:"; cat "${TMPDIR:-/tmp}/ul-frontend-server.log"; exit 1; }
rc=0
BASE="http://localhost:$PORT" "$PYTHON" "$ROOT/tests/frontend/e2e.py" || rc=1
BASE="http://localhost:$PORT" "$PYTHON" "$ROOT/tests/frontend/layout.py" | tail -40 || rc=1
exit $rc
