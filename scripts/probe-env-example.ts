/**
 * Diagnostic for the .env.example tests. Prints NO credentials, passwords or connection strings:
 * only the zod version, pass/fail results for fixed synthetic URIs, and yes/no facts about the
 * MONGODB_URI line in .env.example (scheme, BOM, line endings, quotes, placeholders).
 *
 *   npx tsx scripts/probe-env-example.ts      (run from the project root)
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from '../src/lib/env-schema';

const root = process.cwd();

// --- zod version (read from the installed package; nothing sensitive)
const zodPkg = join(root, 'node_modules', 'zod', 'package.json');
console.log('zod version:', existsSync(zodPkg) ? JSON.parse(readFileSync(zodPkg, 'utf8')).version : 'not found in node_modules');

// --- fixed synthetic inputs (fake values, safe to print)
function run(label: string, src: Record<string, string>) {
  const r = parseEnv(src); // problems contain variable names and fixed reasons only
  console.log(label.padEnd(44), r.ok ? 'ok' : 'REJECTED -> ' + r.problems.map((p) => `${p.name} ${p.reason}`).join('; '));
}
const FAKE = 'mongodb+srv://fakeuser:fakepass@cluster.example.net/?retryWrites=true&w=majority';
const PLACEHOLDER = 'mongodb+srv://<db-user>:<db-password>@<cluster-host>/?retryWrites=true&w=majority';
run('A fake uri, no db name', { MONGODB_URI: FAKE });
run('B fake uri + db name', { MONGODB_URI: FAKE, MONGODB_DB_NAME: 'unbox_love' });
run('C placeholder uri + db name', { MONGODB_URI: PLACEHOLDER, MONGODB_DB_NAME: 'unbox_love' });
run('D placeholders filled with "x" + db name', { MONGODB_URI: PLACEHOLDER.replace(/<[^>]+>/g, 'x'), MONGODB_DB_NAME: 'unbox_love' });

// --- facts about the real file (booleans / counts only; the value itself is never printed)
const file = join(root, '.env.example');
if (!existsSync(file)) {
  console.log('.env.example not found in', root);
} else {
  const text = readFileSync(file, 'utf8');
  console.log('file: BOM =', text.charCodeAt(0) === 0xfeff, '| CRLF line endings =', text.includes('\r\n'), '| lines =', text.split(/\r?\n/).length);
  const lines = text.split(/\r?\n/).filter((l) => l.trim().startsWith('MONGODB_URI='));
  console.log('active MONGODB_URI= lines:', lines.length);
  if (lines.length) {
    const raw = lines[0].trim().slice('MONGODB_URI='.length);
    const first = raw.charAt(0);
    console.log('value length:', raw.length);
    console.log('starts with mongodb+srv://:', raw.startsWith('mongodb+srv://'), '| starts with mongodb://:', raw.startsWith('mongodb://'));
    console.log('first character kind:', first === '"' || first === "'" ? 'QUOTE' : /\s/.test(first) ? 'whitespace' : /[a-z]/i.test(first) ? 'letter' : 'other (code ' + first.charCodeAt(0) + ')');
    console.log('contains quote chars:', /["']/.test(raw), '| contains <placeholder>:', /<[^>]+>/.test(raw), '| contains whitespace:', /\s/.test(raw));
    // true if there is a user:password@ part that is NOT written as <placeholders>
    const cred = /^[^@]*?:\/\/([^@/]+)@/.exec(raw);
    console.log('credentials present that are not <placeholders>:', !!cred && !/<[^>]+>/.test(cred[1]));
    run('E value read from .env.example + db name', { MONGODB_URI: raw, MONGODB_DB_NAME: 'unbox_love' });
  }
}
