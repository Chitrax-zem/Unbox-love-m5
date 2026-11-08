#!/usr/bin/env node
/**
 * Copies the original storefront (preview/) into public/preview/ so Next.js serves it,
 * unchanged, at /preview/index.html while it is migrated to React route by route.
 *
 *   node scripts/sync-preview.mjs          copy, then verify the copy byte-for-byte
 *   node scripts/sync-preview.mjs --check  only verify (exit 1 if public/preview is stale)
 *
 * preview/ stays the single source of truth; public/preview/ is generated and git-ignored.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'preview');
const dest = join(root, 'public', 'preview');

function fail(msg) {
  console.error('sync-preview: ' + msg);
  process.exit(1);
}

/** Map of relative path -> sha256 for every file under dir. */
function manifest(dir) {
  const out = new Map();
  (function walk(d) {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.set(relative(dir, full).split(sep).join('/'), createHash('sha256').update(readFileSync(full)).digest('hex'));
    }
  })(dir);
  return out;
}

function diff(a, b) {
  const problems = [];
  for (const [k, h] of a) {
    if (!b.has(k)) problems.push('missing in copy: ' + k);
    else if (b.get(k) !== h) problems.push('differs: ' + k);
  }
  for (const k of b.keys()) if (!a.has(k)) problems.push('extra in copy: ' + k);
  return problems;
}

if (!existsSync(join(src, 'index.html'))) fail('preview/index.html not found — run from the project (found: ' + src + ')');

if (process.argv.includes('--check')) {
  if (!existsSync(dest)) fail('public/preview does not exist — run `npm run sync:preview`');
  const problems = diff(manifest(src), manifest(dest));
  if (problems.length) fail('public/preview is out of date:\n  ' + problems.join('\n  '));
  console.log(`sync-preview: public/preview matches preview/ (${manifest(src).size} files)`);
  process.exit(0);
}

// Safety: only ever delete the exact generated folder inside this project's public/.
if (dest !== join(root, 'public', 'preview') || !dest.startsWith(root + sep)) fail('refusing to delete unexpected path: ' + dest);

rmSync(dest, { recursive: true, force: true });
mkdirSync(dirname(dest), { recursive: true });
cpSync(src, dest, { recursive: true });

const problems = diff(manifest(src), manifest(dest));
if (problems.length) fail('copy verification failed:\n  ' + problems.join('\n  '));
console.log(`sync-preview: copied and verified ${manifest(dest).size} files -> public/preview/`);
