/**
 * Shop environment (pure). Razorpay and cron settings are OPTIONAL at startup: the catalogue, auth and
 * admin keep working without them; only payment/cron endpoints answer 503 "not configured". Errors
 * name the variable and a fixed reason - never the value.
 */
import { z } from 'zod/v4';
import { MAX_SHIPPING_PAISE, STANDARD_SHIPPING_PAISE } from './constants';
import { productionSite, usesPreviewDatabase } from '../db-target';

const noPlaceholder = (v: string) => !/[<>]/.test(v);
const PLACEHOLDER = 'still contains a <placeholder> - replace it with the real value';

export const razorpayEnvSchema = z.object({
  RAZORPAY_KEY_ID: z.string().trim().regex(/^rzp_(test|live)_[A-Za-z0-9]{6,}$/, 'must look like rzp_test_... or rzp_live_...'),
  RAZORPAY_KEY_SECRET: z.string().trim().min(16, 'must be at least 16 characters').refine(noPlaceholder, PLACEHOLDER),
  RAZORPAY_WEBHOOK_SECRET: z.string().trim().min(16, 'must be at least 16 characters').refine(noPlaceholder, PLACEHOLDER),
});
export type RazorpayConfig = { keyId: string; keySecret: string; webhookSecret: string; mode: 'test' | 'live' };
export type EnvProblem = { name: string; reason: string };

// Expose fixed diagnostic text only. Keep credential lookups inside the parser module.
export function paymentSettingIssues(source: Record<string, string | undefined>, problems: EnvProblem[]) {
  const labels = {
    RAZORPAY_KEY_ID: 'test key ID',
    RAZORPAY_KEY_SECRET: 'test key secret',
    RAZORPAY_WEBHOOK_SECRET: 'webhook secret',
  };
  const invalid = new Set(problems.map(problem => problem.name));
  return  Object.entries(labels).filter(([key]) => invalid.has(key)).map(([key, label]) =>
    label + (source[key]?.trim() ? ' (invalid)' : ' (missing)'));
}

export function parseRazorpayEnv(source: Record<string, string | undefined>): { ok: true; config: RazorpayConfig } | { ok: false; problems: EnvProblem[] } {
  const r = razorpayEnvSchema.safeParse(source);
  if (r.success) {
    return { ok: true, config: { keyId: r.data.RAZORPAY_KEY_ID, keySecret: r.data.RAZORPAY_KEY_SECRET, webhookSecret: r.data.RAZORPAY_WEBHOOK_SECRET, mode: r.data.RAZORPAY_KEY_ID.startsWith('rzp_live_') ? 'live' : 'test' } };
  }
  const seen = new Set<string>(); // one problem per variable (a placeholder can fail several rules at once)
  const problems: EnvProblem[] = [];
  for (const i of r.error.issues) {
    const name = String(i.path[0] ?? 'environment');
    if (seen.has(name)) continue;
    seen.add(name);
    problems.push({ name, reason: i.code === 'invalid_type' && source[name] === undefined ? 'is required' : i.message });
  }
  return { ok: false, problems };
}

/** Shipping is a base fee in integer paise before subtotal eligibility. Anything that is not a whole number in range is a configuration error. */
export function parseShippingFee(source: Record<string, string | undefined>): { ok: true; paise: number } | { ok: false; problems: EnvProblem[] } {
  const raw = (source.SHIPPING_FEE_PAISE ?? '').trim();
  if (raw === '') return { ok: true, paise: STANDARD_SHIPPING_PAISE };
  if (!/^\d{1,7}$/.test(raw) || Number(raw) > MAX_SHIPPING_PAISE) {
    return { ok: false, problems: [{ name: 'SHIPPING_FEE_PAISE', reason: `must be a whole number of paise between 0 and ${MAX_SHIPPING_PAISE}` }] };
  }
  return { ok: true, paise: Number(raw) };
}

/** Bearer secret for the expiry endpoint. No default, minimum length, never a placeholder. */
export function parseCronSecret(source: Record<string, string | undefined>): { ok: true; secret: string } | { ok: false; problems: EnvProblem[] } {
  const raw = (source.CRON_SECRET ?? '').trim();
  if (!raw) return { ok: false, problems: [{ name: 'CRON_SECRET', reason: 'is required' }] };
  if (raw.length < 32) return { ok: false, problems: [{ name: 'CRON_SECRET', reason: 'must be at least 32 characters' }] };
  if (!noPlaceholder(raw)) return { ok: false, problems: [{ name: 'CRON_SECRET', reason: PLACEHOLDER }] };
  return { ok: true, secret: raw };
}

/**
 * What the shop actually uses: the parsed Razorpay settings, or `null` (=> "payments not configured") with the reasons.
 * This storefront is TEST MODE ONLY: a `rzp_live_` key is refused (treated as not configured) unless RAZORPAY_ALLOW_LIVE_MODE=true is set
 * on purpose. Problems name variables and fixed reasons, never values.
 */
export function resolveRazorpay(source: Record<string, string | undefined>): { config: RazorpayConfig | null; problems: EnvProblem[] } {
  const r = parseRazorpayEnv(source);
  if (!r.ok) return { config: null, problems: r.problems };
  if (r.config.mode === 'live' && usesPreviewDatabase(source)) {
    return { config: null, problems: [{ name: 'RAZORPAY_KEY_ID', reason: 'live payments are disabled on preview databases' }] };
  }
  if (r.config.mode === 'live' && source.RAZORPAY_ALLOW_LIVE_MODE !== 'true') {
    return { config: null, problems: [{ name: 'RAZORPAY_KEY_ID', reason: 'is a LIVE key; this deployment accepts test keys (rzp_test_...) only' }] };
  }
  return { config: r.config, problems: [] };
}

// Pause new and resumed checkouts without losing existing webhook or recovery credentials.
// The current browser is sandbox-only. Never reserve real inventory for sandbox orders.
export function checkoutPaused(source: Record<string, string | undefined>): boolean {
  return productionSite(source) || (source.UNBOX_CHECKOUT_PAUSED ?? 'false') !== 'false';
}
