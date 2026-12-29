import { createTransport, type SMTPTransportOptions, type SendMailOptions } from 'nodemailer';
import { chooseOtpEmail, DeliveryError, type EmailProvider } from '../../lib/auth/verification/providers';

async function deliver(options: SMTPTransportOptions, mail: SendMailOptions) {
  const result = await createTransport(options).sendMail(mail);
  if (result.accepted.length !== 1) throw new DeliveryError('brevo_smtp');
}

// SMTP is opt-in on preview only. Never retry an uncertain send with another provider.
export function serverOtpEmail(
  env: Record<string, string | undefined>, preview: boolean,
  report: (label: string) => void, send = deliver,
): EmailProvider | null {
  const pass = env.BREVO_SMTP_KEY?.trim();
  if (!preview || !pass) return chooseOtpEmail(env, preview, report);
  const user = env.BREVO_SMTP_LOGIN?.trim();
  const sender = env.BREVO_FROM_EMAIL?.trim();
  if (!user || !sender || !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(sender)) {
    report('smtp_config_invalid');
    return null;
  }
  return {
    name: 'brevo_smtp',
    async send(message) {
      const signal = AbortSignal.timeout(10000);
      try {
        await send({
          host: 'smtp-relay.brevo.com', port: 587, secure: false, requireTLS: true,
          tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
          auth: { user, pass }, connectionTimeout: 5000, greetingTimeout: 5000,
          socketTimeout: 10000, disableFileAccess: true, disableUrlAccess: true,
        }, {
          from: { name: 'Unbox Love', address: sender },
          to: [{ name: '', address: message.to }],
          subject: message.subject, text: message.text, signal,
        });
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
        report(signal.aborted || code === 'ETIMEDOUT' ? 'smtp_timeout'
          : code === 'EAUTH' ? 'smtp_auth_failed'
          : code === 'ETLS' ? 'smtp_tls_failed'
          : code === 'ECONNECTION' || code === 'ESOCKET' ? 'smtp_connection_failed'
          : code === 'EENVELOPE' ? 'smtp_envelope_rejected' : 'smtp_send_failed');
        throw new DeliveryError('brevo_smtp');
      }
      report('smtp_accepted');
    },
  };
}
