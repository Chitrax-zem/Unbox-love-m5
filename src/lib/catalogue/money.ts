/**
 * Whole-number check for an OPTIONAL money field (e.g. comparePricePaise, stored as `null` when absent).
 *
 * Why this exists: Mongoose skips custom validators for `undefined` but NOT for `null`, so a plain
 * `Number.isInteger` validator rejects the legitimate "no compare price" value (`null`). `null` and
 * `undefined` mean "not set" and are accepted here; every real value must still be a finite integer
 * (decimals, NaN, Infinity and non-numbers are rejected; the schema's min/max reject <= 0 and huge values).
 */
export const isWholeNumberOrUnset = (value: unknown): boolean =>
  value === null || value === undefined || Number.isInteger(value);
