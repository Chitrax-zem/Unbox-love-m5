/**
 * Structural guarantees about the dashboard code (scans source files; computed inside each test,
 * never at describe time, because a throw there is silently reported as a pass by node:test).
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const norm = (f: string) => relative(root, f).replace(/\\/g, '/');
const read = (f: string) => readFileSync(f, 'utf8');
const adminApp = () => walk(join(root, 'src', 'app', 'admin'));
const panelPages = () => adminApp().filter((f) => /\(panel\)[\\/].*page\.tsx$/.test(f));
// Milestone 5 order and payment-issue routes live under /api/admin/orders and /api/admin/payment-issues but use the shop handlers (same owner + CSRF rules); shop-structure.test.ts applies the equivalent checks to them.
const adminRoutes = () => walk(join(root, 'src', 'app', 'api', 'admin')).filter((f) => /route\.ts$/.test(f) && !/session-check/.test(f) && !/[\\/]admin[\\/](orders|payment-issues)[\\/]/.test(f));
const clientFiles = () => adminApp().filter((f) => /\.tsx?$/.test(f) && /^\s*['"]use client['"]/.test(read(f)));

describe('every admin PAGE independently verifies the owner on the server', () => {
  it('finds the expected pages', () => {
    const pages = panelPages().map(norm).sort();
    assert.deepEqual(pages, [
      'src/app/admin/(panel)/categories/page.tsx',
      'src/app/admin/(panel)/inventory/page.tsx',
      'src/app/admin/(panel)/orders/[id]/page.tsx',
      'src/app/admin/(panel)/orders/page.tsx',
      'src/app/admin/(panel)/page.tsx',
      'src/app/admin/(panel)/products/[id]/page.tsx',
      'src/app/admin/(panel)/products/new/page.tsx',
      'src/app/admin/(panel)/products/page.tsx',
    ]);
  });
  it('each page (and the panel layout) calls requireOwnerPage() BEFORE touching any data, and denies instead of rendering', () => {
    const files = [...panelPages(), join(root, 'src', 'app', 'admin', '(panel)', 'layout.tsx')];
    for (const f of files) {
      const src = read(f);
      const guard = src.indexOf('await requireOwnerPage()');
      assert.ok(guard > 0, norm(f) + ' must call requireOwnerPage()');
      for (const data of ['listProducts(', 'getProduct(', 'getDashboard(', 'listCategories(', 'allCategories(', 'deps.repo', 'getAdminDeps']) {
        const at = src.indexOf(data);
        if (at !== -1) assert.ok(at > guard, `${norm(f)}: ${data} used before the owner check`);
      }
      assert.match(src, /if \(!g\.ok\) return <Denied/, norm(f) + ' must render the denial instead of data');
    }
  });
  it('every panel page opts out of caching (force-dynamic)', () => {
    for (const f of [...panelPages(), join(root, 'src', 'app', 'admin', '(panel)', 'layout.tsx'), join(root, 'src', 'app', 'admin', 'login', 'page.tsx')]) {
      assert.match(read(f), /export const dynamic = 'force-dynamic'/, norm(f));
    }
  });
  it('the guard uses the existing database-backed requireOwner and never trusts the request for the role', () => {
    const g = read(join(root, 'src', 'server', 'admin', 'guard.ts'));
    assert.match(g, /requireOwner\(deps\.auth, request\)/);
    assert.match(g, /redirect\('\/admin\/login'\)/);
    assert.equal(/getAdminDeps\(\)[\s\S]*role\s*===?\s*['"]owner['"]/.test(g), false, 'no hand-rolled role comparison');
  });
  it('the login page reads no data and only calls the existing login API', () => {
    const files = adminApp().filter((f) => /login[\\/]/.test(f));
    assert.ok(files.length >= 2);
    for (const f of files) {
      const s = read(f);
      assert.equal(/@\/server|@\/lib\/admin\/service|repo\./.test(s), false, norm(f));
    }
    assert.match(read(join(root, 'src', 'app', 'admin', 'login', 'LoginForm.tsx')), /\/api\/auth\/login/);
  });
});

describe('every admin API route independently verifies the owner', () => {
  it('finds the expected routes', () => {
    assert.deepEqual(adminRoutes().map(norm).sort(), [
      'src/app/api/admin/categories/[id]/route.ts',
      'src/app/api/admin/categories/route.ts',
      'src/app/api/admin/dashboard/route.ts',
      'src/app/api/admin/inventory/[id]/route.ts',
      'src/app/api/admin/products/[id]/route.ts',
      'src/app/api/admin/products/route.ts',
      'src/app/api/admin/uploads/route.ts',
    ]);
  });
  it('each route only delegates to the guarded handlers (no direct repository / model / cookie access)', () => {
    for (const f of adminRoutes()) {
      const s = read(f);
      assert.match(s, /from '@\/lib\/admin\/handlers'/, norm(f));
      assert.match(s, /getAdminDeps/, norm(f));
      assert.equal(/@\/server\/models|mongo-repo|mongoose|cookies\(|headers\(\)/.test(s), false, norm(f) + ' must not bypass the handlers');
      const exported = [...s.matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\(/g)].map((m) => m[1]);
      const calls = [...s.matchAll(/await (handle\w+)\(getAdminDeps/g)].length;
      assert.equal(calls, exported.length, `${norm(f)}: every exported method must call a guarded handler`);
      assert.equal(/force-dynamic/.test(s), true, norm(f));
    }
  });
  it('the shared handler wrapper uses requireOwner + requireCsrf and nothing weaker', () => {
    const s = read(join(root, 'src', 'lib', 'admin', 'handlers.ts'));
    assert.match(s, /requireOwner\(deps\.auth, request\)/);
    assert.match(s, /requireCsrf\(deps\.auth, request, auth\)/);
    assert.equal(/requireUser\(|getCurrentUser\(/.test(s), false);
    assert.equal((s.match(/export const handle\w+/g) ?? []).length, (s.match(/owner\(g, r/g) ?? []).length, 'every exported handler must go through owner()');
  });
  it('there is no public owner registration or promotion path in the new code', () => {
    for (const f of [...adminRoutes(), ...walk(join(root, 'src', 'lib', 'admin')), ...adminApp()]) {
      assert.equal(/createOwner|provisionOwner|OWNER_SETUP_SECRET|role:\s*['"]owner['"]/.test(read(f)), false, norm(f));
    }
  });
});

describe('secrets and server-only code never reach browser bundles', () => {
  it('finds the client components', () => {
    assert.ok(clientFiles().length >= 8, 'expected the dashboard client components');
  });
  it('client components import nothing from the server, the Cloudinary signer, or auth internals, and never read process.env', () => {
    for (const f of clientFiles()) {
      const s = read(f);
      assert.equal(/@\/server|server-only|lib\/admin\/cloudinary|lib\/admin\/cleanup|lib\/auth\/(tokens|password|service|authz|handlers)|process\.env|API_SECRET/.test(s), false, norm(f));
    }
  });
  it('the API secret variable name appears only where the server reads or documents it', () => {
    const allowed = ['src/lib/admin/cloudinary.ts', 'src/lib/admin/handlers.ts'];
    for (const f of [...walk(join(root, 'src')), ...walk(join(root, 'scripts'))].filter((x) => /\.tsx?$/.test(x))) {
      if (read(f).includes('CLOUDINARY_API_SECRET')) assert.ok(allowed.includes(norm(f)), 'unexpected mention in ' + norm(f));
    }
  });
  it('pure admin logic never reads the environment itself (config is passed in)', () => {
    for (const f of walk(join(root, 'src', 'lib', 'admin'))) assert.equal(/process\.env/.test(read(f)), false, norm(f));
  });
  it('no raw-HTML injection and no secret-looking NEXT_PUBLIC variables in the dashboard', () => {
    for (const f of adminApp().filter((x) => /\.tsx?$/.test(x))) {
      const s = read(f);
      assert.equal(/dangerouslySetInnerHTML|innerHTML\s*=/.test(s), false, norm(f));
      assert.equal(/NEXT_PUBLIC_/.test(s), false, norm(f));
    }
  });
});
