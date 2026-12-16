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

async function recordDeferredReservation(
  repo: ShopRepo,
  orderId: string,
  now: Date,
  detail: string,
): Promise<void> {
  const current = await repo.findOrder(orderId);

  if (
    !current ||
    current.status !== 'pending_payment' ||
    current.stockState !== 'reserved' ||
    current.paymentStatus === 'paid' ||
    current.reservationExpiresAt.getTime() > now.getTime()
  ) {
    return;
  }

  await repo.recordPaymentIssue({
    kind: 'reservation_deferred',
    dedupeKey: `reservation_deferred:${orderId}`,
    orderId,
    orderNumber: current.orderNumber,
    razorpayOrderId: current.razorpayOrderId,
    razorpayPaymentId: null,
    expectedAmountPaise: current.totalPaise,
    actualAmountPaise: null,
    currency: null,
    source: 'expiry',
    now,
    detail,
  });
}

export async function runExpiry(repo: ShopRepo, now: Date, opts: { batch?: number; maxBatches?: number; reconcile?: (order: OrderRecord) => Promise<void | import('./reconcile').ExpiryDecision> } = {}): Promise<ExpiryReport> {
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
        const order = await repo.findOrder(orderId);
        if (!order) {
          report.alreadyHandled += 1;
          continue;
        }

        if (
          order.status !== 'pending_payment' ||
          order.stockState !== 'reserved' ||
          order.paymentStatus === 'paid'
        ) {
          report.alreadyHandled += 1;
          continue;
        }

        if (order.reservationExpiresAt.getTime() > now.getTime()) {
          report.notDue += 1;
          continue;
        }

        let expirySnapshot: OrderRecord | undefined;

        if (
          order.razorpayOrderId ||
          order.paymentInitAt ||
          order.paymentInitAmbiguous
        ) {
          try {
            const decision = await opts.reconcile?.(order);
            const current = await repo.findOrder(orderId);

            if (
              !current ||
              current.paymentStatus === 'paid' ||
              current.stockState !== 'reserved' ||
              current.status !== 'pending_payment'
            ) {
              report.alreadyHandled += 1;
              continue;
            }

            if (
              !decision ||
              decision.kind !== 'release' ||
              decision.snapshot.id !== orderId ||
              !decision.snapshot.razorpayOrderId ||
              decision.snapshot.paymentInitAmbiguous
            ) {
              report.deferred += 1;
              failed.add(orderId);
              try {
                await recordDeferredReservation(
                  repo, orderId, now,
                  'Payment reconciliation did not establish safe release',
                );
              } catch {
                report.errors += 1;
                console.error('[expiry] deferred reservation alert failed', orderId);
              }
              continue;
            }

            expirySnapshot = {
              ...decision.snapshot,
              paymentInitAt: decision.snapshot.paymentInitAt
                ? new Date(decision.snapshot.paymentInitAt.getTime())
                : null,
            };
          } catch {
            report.deferred += 1;
            failed.add(orderId);
            try {
              await recordDeferredReservation(
                repo, orderId, now,
                'Payment reconciliation failed or is unavailable',
              );
            } catch {
              report.errors += 1;
              console.error('[expiry] deferred reservation alert failed', orderId);
            }
            continue;
          }
        }

        const r = await repo.releaseReservation({
          orderId,
          reason: 'expired',
          now,
          expirySnapshot,
        });

        if (r === 'ambiguous') {
          report.deferred += 1;
          failed.add(orderId);
          try {
            await recordDeferredReservation(
              repo, orderId, now,
              'Reservation state changed before safe release',
            );
          } catch {
            report.errors += 1;
            console.error('[expiry] deferred reservation alert failed', orderId);
          }
          continue;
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
