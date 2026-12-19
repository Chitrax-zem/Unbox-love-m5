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
