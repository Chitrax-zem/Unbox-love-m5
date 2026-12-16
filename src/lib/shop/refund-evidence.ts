import {
  verifyRefundEvidence,
  REFUND_ID_RE,
  type RefundExpectation,
  type RefundVerification,
} from './refund-verification';

export type RefundEvidenceReader =
  (refundId: string) => Promise<unknown>;

export type RefundEvidenceResult =
  | RefundVerification
  | { ok: false; code: 'refund_verification_unavailable' };

export async function checkRefundEvidence(
  expected: RefundExpectation,
  reader?: RefundEvidenceReader,
): Promise<RefundEvidenceResult> {
  if (!REFUND_ID_RE.test(expected.refundId)) {
    return { ok: false, code: 'invalid_reference' };
  }

  if (!reader) {
    return {
      ok: false,
      code: 'refund_verification_unavailable',
    };
  }

  try {
    const evidence = await reader(expected.refundId);
    return verifyRefundEvidence(expected, evidence);
  } catch {
    return {
      ok: false,
      code: 'refund_verification_unavailable',
    };
  }
}