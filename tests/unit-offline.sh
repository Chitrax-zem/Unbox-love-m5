#!/usr/bin/env bash
# Runs the pure-TypeScript unit tests and a strict type-check WITHOUT `npm install`,
# using globally installed zod / typescript / tsx. Intended only for environments where the
# npm registry is blocked. The normal workflow is `npm install && npm run test:unit`.
#
#   NODE_TOOLS=/path/to/node_modules ./tests/unit-offline.sh
#
# It executes and type-checks src/lib/** (framework-free code) only. Files that import next, mongoose or
# server-only (src/server/**, src/app/**) cannot be executed or type-checked this way.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TOOLS="${NODE_TOOLS:-/opt/npm-tools/node_modules}"
for pkg in zod typescript tsx; do
  if [ ! -d "$TOOLS/$pkg" ]; then echo "SKIPPED: $pkg not found in $TOOLS (set NODE_TOOLS)"; exit 0; fi
done
echo "zod $(node -p "require('$TOOLS/zod/package.json').version") · typescript $(node -p "require('$TOOLS/typescript/package.json').version") · tsx $(node -p "require('$TOOLS/tsx/package.json').version")"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/src" "$WORK/tests"
cp -r "$ROOT/src/lib" "$WORK/src/lib"
# read-only copies: structural tests scan these files (they are never executed or type-checked here)
cp -r "$ROOT/src/app" "$WORK/src/app"; cp -r "$ROOT/src/server" "$WORK/src/server"; cp -r "$ROOT/scripts" "$WORK/scripts"
cp -r "$ROOT/tests/unit" "$WORK/tests/unit"; cp -r "$ROOT/tests/helpers" "$WORK/tests/helpers"; cp -r "$ROOT/tests/frontend" "$WORK/tests/frontend"
cp "$ROOT/.env.example" "$WORK/.env.example"; cp "$ROOT/next.config.ts" "$WORK/next.config.ts"
ln -s "$TOOLS" "$WORK/node_modules"
# the project's own compiler options, minus the Next.js plugin, limited to the pure files
node -e '
const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
delete c.compilerOptions.plugins; c.compilerOptions.incremental = false; c.compilerOptions.types = ["node"];
c.include = ["src/lib/**/*.ts", "tests/unit/**/*.ts", "tests/frontend/**/*.ts"]; delete c.exclude;
require("fs").writeFileSync(process.argv[2], JSON.stringify(c, null, 2));
' "$ROOT/tsconfig.json" "$WORK/tsconfig.json"

cd "$WORK"
echo "== unit tests"; cp "$ROOT/scripts/run-unit-tests.mjs" "$WORK/scripts/"; (cd "$WORK" && node scripts/run-unit-tests.mjs) || { echo "UNIT TESTS FAILED"; exit 1; }
echo "== type-check (strict)"; "$TOOLS/.bin/tsc" -p tsconfig.json && echo "types ok"
