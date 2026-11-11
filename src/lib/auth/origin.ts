/**
 * CSRF defence part 1: same-origin enforcement for state-changing requests.
 *
 * SameSite=Lax alone is not a complete defence, so every state-changing auth request must prove
 * it was sent by OUR pages:
 *   - If the browser sent `Sec-Fetch-Site`, it must be `same-origin` (not `same-site`, which would
 *     allow a sibling subdomain, and not `cross-site`).
 *   - `Origin` must EXACTLY equal one of the configured allowed origins (APP_ORIGIN plus, on Vercel, this deployment's own
 *     platform-provided host - see `deploymentOrigins`); `Origin: null` is rejected. No wildcards, no suffix matching.
 *   - Only if `Origin` is absent do we fall back to the `Referer`'s origin.
 *   - Neither header present => rejected (a legitimate browser fetch always sends one).
 * The allowed origins come from configuration / platform variables, never from the Host or Origin of the request.
 */
import { isIP, isIPv6 } from 'node:net';

export function checkRequestOrigin(headers: Headers, allowed: string | readonly string[]): boolean {
  const list = typeof allowed === 'string' ? [allowed] : allowed;
  const ok = (candidate: string) => list.includes(candidate);
  const site = headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;

  const origin = headers.get('origin');
  if (origin !== null) return ok(origin);

  const referer = headers.get('referer');
  if (referer) {
    try {
      return ok(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  return false;
}

/** Hosts Vercel assigns look like `project-abc123-team.vercel.app`. Anything else (or anything with a scheme/path) is ignored. */
const VERCEL_HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.vercel\.app$/i;

/**
 * Extra origins that are legitimately THIS deployment, derived from variables Vercel itself injects at runtime
 * (never from the request): VERCEL_URL (this deployment's unique host) and VERCEL_BRANCH_URL (its branch alias).
 * Only active when VERCEL=1. Each is an exact https origin, so another project's `*.vercel.app` host or any other
 * origin is still rejected, and a request cannot choose its own entry.
 */
export function deploymentOrigins(source: Record<string, string | undefined>): string[] {
  if (source.VERCEL !== '1') return [];
  const out: string[] = [];
  for (const name of ['VERCEL_URL', 'VERCEL_BRANCH_URL'] as const) {
    const host = (source[name] ?? '').trim();
    if (host && VERCEL_HOST.test(host)) out.push(`https://${host.toLowerCase()}`);
  }
  return out;
}

/**
 * Client IP for rate limiting. Proxy headers are only honoured when explicitly trusted
 * (automatically on Vercel, which overwrites them; otherwise via TRUST_PROXY_HEADERS=true),
 * because on a directly exposed server a client could forge them to dodge the limiter.
 */
export function clientIp(headers: Headers, trustProxy: boolean): string {
  if (!trustProxy) return 'unknown';
  const candidates = [
    headers.get('x-vercel-forwarded-for'),
    headers.get('x-real-ip'),
    headers.get('x-forwarded-for')?.split(',')[0],
  ];
  for (const c of candidates) {
    const v = c?.trim();
    if (v && isIP(v)) return normalizeIp(v);
  }
  return 'unknown';
}

/**
 * Canonical rate-limit identity for an address. IPv4 stays as is. IPv6 is lower-cased, expanded and
 * reduced to its /64 prefix (one subscriber normally owns a whole /64, so per-address buckets would be
 * trivially bypassed); IPv4-mapped IPv6 (::ffff:a.b.c.d) is treated as the IPv4 address.
 */
export function normalizeIp(ip: string): string {
  if (!isIPv6(ip)) return ip;
  const lower = ip.toLowerCase();
  const mapped = /^(?:0{0,4}:){0,5}:?ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (mapped) return mapped[1];
  let head = lower;
  let tail = '';
  if (lower.includes('::')) { const [h, t] = lower.split('::'); head = h; tail = t; }
  const groups = (s: string) => (s ? s.split(':') : []);
  const h = groups(head), t = groups(tail);
  const full = lower.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return full.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
