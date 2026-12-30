/** Provider contracts and a Resend adapter. Tests inject fakes; no provider is contacted at module load. */
export type EmailMessage = { to: string; subject: string; text: string };
export interface EmailProvider { readonly name: string; send(message: EmailMessage): Promise<void> }

export class DeliveryError extends Error {
  constructor(provider = 'email') { super('message delivery failed'); this.name = 'DeliveryError'; this.provider = provider; }
  readonly provider: string;
}

// Allow only fixed diagnostic labels. Never log provider text, request data or exceptions.
function cleanSetting(raw: string): string {
  return raw.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

async function rejection(response: Response): Promise<string> {
  const status = response.status;
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'provider_error';
  const body: unknown = await response.json().catch(() => null);
  const detail = body && typeof body === 'object' && 'message' in body ? body.message : null;
  if (typeof detail === 'string') {
    if (/only send testing emails/i.test(detail)) return 'test_recipient_restricted';
    if (/domain.*not verified/i.test(detail)) return 'domain_unverified';
    if (/api key.*invalid|invalid api key|missing api key/i.test(detail)) return 'key_rejected';
    if (/from.*(invalid|format)|invalid.*from/i.test(detail)) return 'sender_format';
  }
  return 'http_' + status;
}

export function createResendEmailProvider(
  key: string, sender: string, fetchImpl: typeof fetch = fetch, report?: (outcome: string) => void,
): EmailProvider {
  const apiKey = cleanSetting(key).replace(/^Bearer\s+/i, '');
  const fromEmail = cleanSetting(sender);
  if (!apiKey.trim() || !fromEmail.trim()) throw new Error('Resend configuration is required');
  return {
    name: 'resend',
    async send(message) {
      const signal = AbortSignal.timeout(10_000);
      let response: Response;
      try {
        response = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: { 'User-Agent': 'UnboxLove/1.0', Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: fromEmail, to: [message.to], subject: message.subject, text: message.text }),
          cache: 'no-store',
          signal,
        });
      } catch {
        report?.(signal.aborted ? 'timeout' : 'network_error');
        throw new DeliveryError('resend');
      }
      if (!response.ok) {
        report?.(await rejection(response));
        throw new DeliveryError('resend');
      }
      report?.('accepted');
    },
  };
}

// Keep provider responses out of logs, even if they include credentials or IPs.
async function brevoFailure(response: Response): Promise<string> {
  const fallback = 'brevo_http_' + response.status;
  if (response.status !== 401 && response.status !== 403) return fallback;
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('message' in body) || typeof body.message !== 'string') return fallback;
  const message = body.message;
  if (/\bip\b/i.test(message) && /unrecogn|unauthor|not author|not allowed|block|white.?list|allow.?list|authorised_ips/i.test(message)) {
    return fallback + '_ip_blocked';
  }
  if (/\b(?:api[ _-]?)?key\b/i.test(message) && /not found|invalid|missing|expired|disabled|deactivated|revoked/i.test(message)) {
    return fallback + '_key_rejected';
  }
  return fallback;
}

// Production requires explicit opt-in. Preserve preview selection.
// Never retry a failed send via another provider.
export function chooseOtpEmail(
  env: Record<string, string | undefined>, preview: boolean,
  report: (outcome: string) => void, transport: typeof fetch = fetch,
): EmailProvider | null {
  const key = cleanSetting(env.BREVO_API_KEY ?? '');
  const sender = cleanSetting(env.BREVO_FROM_EMAIL ?? '');
  const productionBrevo = !preview && env.UNBOX_EMAIL_PROVIDER === 'brevo';
  if (productionBrevo && (!key || !sender)) return null;
  if ((preview || productionBrevo) && key && sender) {
    if (!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(sender)) {
      report('brevo_sender_format');
      return null;
    }
    return {
      name: 'brevo',
      async send(message) {
        const signal = AbortSignal.timeout(10_000);
        let response: Response;
        try {
          response = await transport('https://api.brevo.com/v3/smtp/email', {
            method: 'POST', redirect: 'error', cache: 'no-store', signal,
            headers: { 'api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              sender: { name: 'Unbox Love', email: sender },
              to: [{ email: message.to }], subject: message.subject, textContent: message.text,
            }),
          });
        } catch {
          report(signal.aborted ? 'brevo_timeout' : 'brevo_network_error');
          throw new DeliveryError('brevo');
        }
        if (response.status !== 201) {
          report(await brevoFailure(response));
          throw new DeliveryError('brevo');
        }
      },
    };
  }
  const token = env.RESEND_API_KEY?.trim();
  const from = env.RESEND_FROM_EMAIL?.trim();
  return token && from ? createResendEmailProvider(token, from, transport, preview ? report : undefined) : null;
}
