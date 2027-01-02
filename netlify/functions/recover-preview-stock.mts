// The published deploy of the sandbox site is the only allowed caller and target.
// Do not derive the destination from request input, deploy URLs or settings.
export const config = { schedule: '*/5 * * * *' };

export default async function recover(_request: Request, context: { site: { id: string } }) {
  if (context.site.id !== 'a9853afd-44ab-45c1-bf9c-c059e85414f3' ||
      process.env.UNBOX_PREVIEW_RECOVERY_ENABLED !== 'true' ||
      process.env.UNBOX_PRODUCTION_DB !== undefined ||
      process.env.NETLIFY_DEV === 'true') return;

  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < 32) throw new Error('Preview recovery is missing its credential');

  // Reuse the authenticated route, including payment reconciliation and atomic stock release.
  const response = await fetch('https://unbox-love-preview.netlify.app/api/cron/expire-reservations', {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: 'Bearer ' + secret },
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status !== 200) throw new Error('Preview recovery HTTP ' + response.status);
  const { report } = await response.json();
  const counts = ['scanned', 'released', 'alreadyHandled', 'notDue', 'errors', 'deferred'];
  if (typeof report?.truncated !== 'boolean' ||
      !counts.every(k => Number.isSafeInteger(report[k]) && report[k] >= 0)) {
    throw new Error('Invalid preview recovery report');
  }
  console.info('Preview stock recovery', Object.fromEntries(counts.map(k => [k, report[k]])), { truncated: report.truncated });
  if (report.errors || report.deferred || report.truncated) throw new Error('Incomplete preview recovery');
}
