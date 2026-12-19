/**
 * Authentication environment (pure). Kept separate from the database env schema so the public
 * catalogue and /api/health keep working even if auth is not configured yet.
 *
 * Fail-safe rules: AUTH_SECRET has no default in ANY environment; in production APP_ORIGIN is
 * required, must be https and must not be localhost. Errors name the variable and a fixed reason;
 * they never echo values.
 */
import { z } from 'zod/v4';
import { MIN_SECRET_LENGTH } from './constants';
import { deploymentOrigins, netlifySite, type ProxyTrust } from './origin';

export const authEnvSchema = z.object({
  AUTH_SECRET: z
    .string()
    .trim()
    .min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`)
    .refine((v) => !/[<>]/.test(v), 'still contains a <placeholder> — replace it with a generated secret'),
  APP_ORIGIN: z.string().trim().optional(),
});

export type AuthConfig = {
  authSecret: string;
  /** Exact origin the site is served from, e.g. https://unboxlove.in — used for CSRF origin checks. */
  appOrigin: string;
  /** Every origin accepted by the same-origin check: `appOrigin` first, then this deployment's own approved hosts. Optional so existing literals keep working: absent => [appOrigin]. */
  allowedOrigins?: readonly string[];
  secureCookies: boolean;
  trustProxy: ProxyTrust;
};
export type AuthEnvProblem = { name: string; reason: string };
export type AuthEnvResult = { ok: true; config: AuthConfig } | { ok: false; problems: AuthEnvProblem[] };

const DEV_ORIGIN = 'http://localhost:3000';

export function parseAuthEnv(source: Record<string, string | undefined>, builtOrigins = ''): AuthEnvResult {
  const production = source.NODE_ENV === 'production';
  const problems: AuthEnvProblem[] = [];

  const r = authEnvSchema.safeParse(source);
  if (!r.success) {
    for (const issue of r.error.issues) {
      const name = String(issue.path[0] ?? 'environment');
      const reason = issue.code === 'invalid_type' && source[name] === undefined ? 'is required'
        : issue.code === 'too_small' || issue.code === 'custom' ? issue.message : 'is invalid';
      problems.push({ name, reason });
    }
  }

  let appOrigin = '';
  const rawOrigin = (source.APP_ORIGIN ?? '').trim();
  if (!rawOrigin) {
    if (production) problems.push({ name: 'APP_ORIGIN', reason: 'is required in production' });
    else appOrigin = DEV_ORIGIN;
  } else {
    try {
      const u = new URL(rawOrigin);
      if (u.origin !== rawOrigin.replace(/\/$/, '')) throw new Error('not an origin');
      if (production && u.protocol !== 'https:') problems.push({ name: 'APP_ORIGIN', reason: 'must be https in production' });
      else if (production && /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(u.hostname)) problems.push({ name: 'APP_ORIGIN', reason: 'must not be localhost in production' });
      else appOrigin = u.origin;
    } catch {
      problems.push({ name: 'APP_ORIGIN', reason: 'must be an origin like https://example.com (no path)' });
    }
  }

  if (problems.length || !r.success) return { ok: false, problems };
  const trustProxy: ProxyTrust = netlifySite(source) ? 'netlify'
    : source.TRUST_PROXY_HEADERS === 'true' || source.VERCEL === '1';
  const allowedOrigins = [...new Set([appOrigin, ...deploymentOrigins(source, builtOrigins)])];
  return { ok: true, config: { authSecret: r.data.AUTH_SECRET, appOrigin, allowedOrigins, secureCookies: production, trustProxy } };
}

/** The origins the same-origin check accepts for this configuration. */
export const allowedOriginsOf = (c: Pick<AuthConfig, 'appOrigin' | 'allowedOrigins'>): readonly string[] => c.allowedOrigins ?? [c.appOrigin];
