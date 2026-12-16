/**
 * Pure refund evidence validation.
 * No network calls, credentials or database mutations.
 */
export const REFUND_ID_RE = /^rfnd_[A-Za-z0-9]{6,40}$/;

export type RefundExpectation = {
  refundId: string;
  paymentId: string;
  amountPaise: number;
};

export type RefundVerification =
  | { ok: true; refundId: string; amountPaise: number }
  | {
      ok: false;
      code:
        | 'invalid_reference'
        | 'invalid_amount'
        | 'invalid_evidence'
        | 'refund_mismatch'
        | 'refund_not_processed';
    };

export function verifyRefundEvidence(
  expected: RefundExpectation,
  evidence: unknown,
): RefundVerification {
  if (
    !REFUND_ID_RE.test(expected.refundId) ||
    !/^pay_[A-Za-z0-9]{6,40}$/.test(expected.paymentId)
  ) {
    return { ok: false, code: 'invalid_reference' };
  }

  if (
    !Number.isSafeInteger(expected.amountPaise) ||
    expected.amountPaise <= 0
  ) {
    return { ok: false, code: 'invalid_amount' };
  }

  if (
    !evidence ||
    typeof evidence !== 'object' ||
    Array.isArray(evidence)
  ) {
    return { ok: false, code: 'invalid_evidence' };
  }

  const r = evidence as Record<string, unknown>;

  if (
    r.entity !== 'refund' ||
    typeof r.id !== 'string' ||
    typeof r.payment_id !== 'string' ||
    typeof r.amount !== 'number' ||
    !Number.isSafeInteger(r.amount) ||
    r.amount <= 0 ||
    typeof r.currency !== 'string' ||
    typeof r.status !== 'string'
  ) {
    return { ok: false, code: 'invalid_evidence' };
  }

  if (
    r.id !== expected.refundId ||
    r.payment_id !== expected.paymentId ||
    r.amount !== expected.amountPaise ||
    r.currency !== 'INR'
  ) {
    return { ok: false, code: 'refund_mismatch' };
  }

  if (r.status !== 'processed') {
    return { ok: false, code: 'refund_not_processed' };
  }

  return {
    ok: true,
    refundId: expected.refundId,
    amountPaise: expected.amountPaise,
  };
}