/**
 * Reservation-expiry worker core. Frameworks and schedulers (HTTP cron endpoint, CLI script) only call
 * `runExpiry`; the safety lives in `ShopRepo.releaseReservation`, which is atomic + idempotent:
 *   - an order is released at most once, however many workers run at the same time;
 *   - a PAID order is never released;
 *   - a payment that wins the race simply makes the release a no-op (`not_pending`).
 */
import { EXPIRY_BATCH, EXPIRY_MAX_BATCHES } from './constants';
import { StockRestoreError } from './errors';
import type { OrderRecord, ShopRepo } from './types';

export type ExpiryReport = { scanned: number; released: number; alreadyHandled: number; notDue: number; errors: number; deferred: number; truncated: boolean };

export async function runExpiry(repo: ShopRepo, now: Date, opts: { batch?: number; maxBatches?: number; reconcile?: (order: OrderRecord) => Promise<void> } = {}): Promise<ExpiryReport> {
  const batch = opts.batch ?? EXPIRY_BATCH;
  const maxBatches = opts.maxBatches ?? EXPIRY_MAX_BATCHES;
  const report: ExpiryReport = { scanned: 0, released: 0, alreadyHandled: 0, notDue: 0, errors: 0, deferred: 0, truncated: false };
  const failed = new Set<string>(); // an order that errored is not retried within the same run (the next run will)
  for (let pass = 0; pass < maxBatches; pass += 1) {
    const ids = (await repo.findExpiredOrderIds(now, batch + failed.size)).filter((id) => !failed.has(id)).slice(0, batch);
    if (!ids.length) { report.truncated = failed.size > 0; return report; }
    for (const orderId of ids) {
      report.scanned += 1;
      try {
        let r = await repo.releaseReservation({ orderId, reason: 'expired', now });
        if (r === 'ambiguous') {
          // Razorpay MAY hold an order for this receipt (creation timed out). Ask Razorpay before giving the stock back; if it cannot
          // be asked, keep the stock held and try again next run - never release on a guess.
          const order = await repo.findOrder(orderId);
          let safe = false;
          if (order && opts.reconcile) { try { await opts.reconcile(order); safe = true; } catch { safe = false; } }
          if (!safe) { report.deferred += 1; failed.add(orderId); continue; }
          r = await repo.releaseReservation({ orderId, reason: 'expired', now, allowAmbiguous: true });
        }
        if (r === 'released') report.released += 1;
        else if (r === 'not_due') report.notDue += 1;
        else report.alreadyHandled += 1; // not_pending / not_found: another worker or a payment got there first
      } catch (err) {
        report.errors += 1;
        failed.add(orderId);
        const e = err as { name?: string; code?: string | number };
        console.error('[expiry] release failed for order', orderId, e?.name ?? 'Error', e?.code ?? ''); // never the message
        if (err instanceof StockRestoreError) {
          // The whole release was rolled back (order still reserved). Leave a durable note for the owner; never let this hide the error.
          await repo.recordPaymentIssue({
            kind: 'stock_restore_failed', dedupeKey: `stock_restore_failed:${orderId}`, orderId, orderNumber: null, razorpayOrderId: null, razorpayPaymentId: null,
            expectedAmountPaise: null, actualAmountPaise: null, currency: null, source: 'expiry', now,
            detail: 'stock could not be returned for every product of this expired order; nothing was changed',
          }).catch(() => undefined);
        }
      }
    }
  }
  report.truncated = true; // more work may remain; the next run continues
  return report;
}
