/** Provider contracts and a Resend adapter. Tests inject fakes; no provider is contacted at module load. */
export type EmailMessage = { to: string; subject: string; text: string };
export interface EmailProvider { readonly name: string; send(message: EmailMessage): Promise<void> }

export class DeliveryError extends Error {
  constructor(provider = 'email') { super('message delivery failed'); this.name = 'DeliveryError'; this.provider = provider; }
  readonly provider: string;
}

export function createResendEmailProvider(apiKey: string, fromEmail: string, fetchImpl: typeof fetch = fetch): EmailProvider {
  if (!apiKey.trim() || !fromEmail.trim()) throw new Error('Resend configuration is required');
  return {
    name: 'resend',
    async send(message) {
      let response: Response;
      try {
        response = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: fromEmail, to: [message.to], subject: message.subject, text: message.text }),
          cache: 'no-store',
          signal: AbortSignal.timeout(10_000),
        });
      } catch { throw new DeliveryError('resend'); }
      if (!response.ok) throw new DeliveryError('resend');
    },
  };
}
