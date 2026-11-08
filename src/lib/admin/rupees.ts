/**
 * Rupees <-> integer paise using STRING arithmetic only, so no floating-point value is ever produced
 * for money (0.1 + 0.2 style errors cannot occur). Used by the admin form; the server re-validates
 * the resulting integer with the product schema.
 */
export type RupeeParse = { ok: true; paise: number } | { ok: false; reason: string };

/** "1,299", "1299.5", "1299.50" -> 129900 / 129950. Rejects empty, negative, exponent, >2 decimals, junk. */
export function rupeesToPaise(input: string): RupeeParse {
  const s = input.trim().replace(/,/g, '');
  if (s === '') return { ok: false, reason: 'is required' };
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return { ok: false, reason: 'must be an amount like 499 or 499.50 (at most 2 decimals)' };
  const paise = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(paise)) return { ok: false, reason: 'is too large' };
  return { ok: true, paise };
}

/** 129950 -> "1299.50" (integer maths + string padding). Returns '' for non-integers/negatives. */
export function paiseToRupeeString(paise: number): string {
  if (!Number.isInteger(paise) || paise < 0) return '';
  const rupees = Math.floor(paise / 100);
  const rem = paise % 100;
  return `${rupees}.${String(rem).padStart(2, '0')}`;
}

/** 129900 -> "₹1,299" ; 129950 -> "₹1,299.50" (Indian digit grouping). */
export function formatPaise(paise: number): string {
  if (!Number.isInteger(paise) || paise < 0) return '—';
  const rupees = String(Math.floor(paise / 100));
  const rem = paise % 100;
  const last3 = rupees.slice(-3);
  const rest = rupees.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3 : last3;
  return '₹' + grouped + (rem ? '.' + String(rem).padStart(2, '0') : '');
}
