#!/usr/bin/env bash
# Runs every available check. Needs: node, python3, playwright (python) + Chromium.
# Unit tests run with the project's own deps if `npm install` has been done, otherwise with
# globally installed tools (tests/unit-offline.sh), otherwise they are reported as SKIPPED.
set -u -o pipefail
cd "$(dirname "$0")/.."
fail=0
echo "== 1. JavaScript syntax (node --check)"
for f in preview/js/*.js preview/js/data/*.js scripts/*.mjs; do node --check "$f" && echo "ok  $f" || { echo "FAIL $f"; fail=1; }; done
echo; echo "== 2. Preview -> public/preview sync (Next.js bridge)"
node scripts/sync-preview.mjs && node scripts/sync-preview.mjs --check || fail=1
echo; echo "== 3. Colour contrast (WCAG)"
python3 tests/contrast.py | tail -1 || fail=1
echo; echo "== 4. TypeScript unit tests + type-check"
if [ -x node_modules/.bin/tsx ]; then
  npm run --silent test:unit 2>&1 | grep -E "^# (tests|pass|fail)" ; [ "${PIPESTATUS[0]}" -eq 0 ] || fail=1
  npm run --silent typecheck && echo "types ok" || fail=1
else
  echo "(project dependencies not installed — using tests/unit-offline.sh)"
  bash tests/unit-offline.sh || fail=1
fi
echo; echo "== 5. Served over HTTP (both layouts)"
python3 tests/http_check.py || fail=1
echo; echo "== 6. Browser flows (Playwright, desktop + tablet + phone)"
python3 tests/check.py | tail -1 || fail=1
echo; [ $fail -eq 0 ] && echo "ALL CHECKS PASSED" || echo "SOME CHECKS FAILED"
exit $fail
