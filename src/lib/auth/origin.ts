/**
 * CSRF defence part 1: same-origin enforcement for state-changing requests.
 *
 * SameSite=Lax alone is not a complete defence, so every state-changing auth request must prove
 * it was sent by OUR pages:
 *   - If the browser sent `Sec-Fetch-Site`, it must be `same-origin` (not `same-site`, which would
 *     allow a sibling subdomain, and not `cross-site`).
 *   - `Origin` must EXACTLY equal one of the configured allowed origins (APP_ORIGIN plus this deployment's own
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

type Source = Record<string, string | undefined>;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Require server-side runtime metadata, not a request header or a development proxy. */
export function netlifySite(source: Source): string | undefined {
  const site = source.SITE_NAME;
  if (source.NODE_ENV !== 'production' || source.NETLIFY_DEV === 'true' || source.VERCEL === '1') return;
  if (source.SITE_ID?.trim() && site && DNS_LABEL.test(site)) return site;
}

/** Match only exact URLs from this build for this site. Never match arbitrary branch URLs. */
export function deploymentOrigins(source: Source, builtOrigins = ''): string[] {
  const site = netlifySite(source);
  if (site) {
    return builtOrigins.split(' ').filter((origin) => {
      const label = /^https:\/\/([a-z0-9-]+)\.netlify\.app$/.exec(origin)?.[1];
      return !!label && DNS_LABEL.test(label) && (label === site || label.endsWith('--' + site));
    });
  }
  if (source.VERCEL !== '1') return [];
  const out: string[] = [];
  for (const name of ['VERCEL_URL', 'VERCEL_BRANCH_URL'] as const) {
    const host = (source[name] ?? '').trim();
    if (host && VERCEL_HOST.test(host)) out.push(`https://${host.toLowerCase()}`);
  }
  return out;
}

export type ProxyTrust = boolean | 'netlify';

/** Keep the Netlify connection address separate from generic forwarding headers. */
export function clientIp(headers: Headers, trustProxy: ProxyTrust): string {
  if (trustProxy === 'netlify') {
    const ip = headers.get('x-nf-client-connection-ip')?.trim();
    return ip && !ip.includes('%') && isIP(ip) ? normalizeIp(ip) : 'unknown';
  }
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
