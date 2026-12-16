/**
 * Pure refund ledger validation.
 * No provider calls, database writes or inventory changes.
 */

export type RefundLedgerEntry = Readonly<{
  refundId: string;
  paymentId: string;
  amountPaise: number;
  recordedAt: string;
}>;

export type RefundLedgerResult =
  | {
      ok: true;
      entries: readonly RefundLedgerEntry[];
      refundedPaise: number;
      remainingPaise: number;
      duplicate: boolean;
    }
  | {
      ok: false;
      code:
        | 'invalid_entry'
        | 'invalid_ledger'
        | 'reference_conflict'
        | 'refund_limit_exceeded';
    };

const validAmount = (n: number) =>
  Number.isSafeInteger(n) && n > 0;

function validEntry(e: unknown): e is RefundLedgerEntry {
  if (!e || typeof e !== 'object' || Array.isArray(e)) {
    return false;
  }

  const value = e as Record<string, unknown>;

  if (
    typeof value.refundId !== 'string' ||
    typeof value.paymentId !== 'string' ||
    typeof value.amountPaise !== 'number' ||
    typeof value.recordedAt !== 'string'
  ) {
    return false;
  }

  return (
    /^rfnd_[A-Za-z0-9]{6,40}$/.test(value.refundId) &&
    /^pay_[A-Za-z0-9]{6,40}$/.test(value.paymentId) &&
    validAmount(value.amountPaise) &&
    Number.isFinite(Date.parse(value.recordedAt))
  );
}

export function appendMockRefund(
  entries: readonly RefundLedgerEntry[],
  capturedPaise: number,
  candidate: RefundLedgerEntry,
): RefundLedgerResult {
  if (!validAmount(capturedPaise) || !validEntry(candidate)) {
    return { ok: false, code: 'invalid_entry' };
  }

  if (!Array.isArray(entries)) {
    return { ok: false, code: 'invalid_ledger' };
  }

  const seen = new Set<string>();
  let refundedPaise = 0;

  for (const e of entries) {
    if (!validEntry(e) || seen.has(e.refundId)) {
      return { ok: false, code: 'invalid_ledger' };
    }

    seen.add(e.refundId);

    if (e.paymentId === candidate.paymentId) {
      refundedPaise += e.amountPaise;

      if (
        !Number.isSafeInteger(refundedPaise) ||
        refundedPaise > capturedPaise
      ) {
        return { ok: false, code: 'invalid_ledger' };
      }
    }
  }

  const existing = entries.find(
    e => e.refundId === candidate.refundId,
  );

  if (existing) {
    if (
      existing.paymentId !== candidate.paymentId ||
      existing.amountPaise !== candidate.amountPaise
    ) {
      return { ok: false, code: 'reference_conflict' };
    }

    return {
      ok: true,
      entries,
      refundedPaise,
      remainingPaise: capturedPaise - refundedPaise,
      duplicate: true,
    };
  }

  if (candidate.amountPaise > capturedPaise - refundedPaise) {
    return { ok: false, code: 'refund_limit_exceeded' };
  }

  refundedPaise += candidate.amountPaise;

  return {
    ok: true,
    entries: [...entries, { ...candidate }],
    refundedPaise,
    remainingPaise: capturedPaise - refundedPaise,
    duplicate: false,
  };
}