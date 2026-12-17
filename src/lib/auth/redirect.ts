/**
 * Open-redirect protection. Only same-site relative paths are accepted; anything else falls back.
 * Rejected: absolute URLs, protocol-relative (`//host`), backslashes (browsers treat `\` as `/`),
 * control characters, other schemes, and anything that resolves to a different origin.
 */
export function safeRedirectPath(input: string | null | undefined, fallback = '/'): string {
  if (typeof input !== 'string' || input.length === 0 || input.length > 200) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(input)) return fallback;
  // percent-encoded control characters and backslashes are never legitimate in a post-login path
  if (/%(?:[01][0-9a-f]|7f|5c)/i.test(input)) return fallback;
  if (!input.startsWith('/') || input.startsWith('//')) return fallback;
  try {
    const base = 'https://redirect-check.invalid';
    const u = new URL(input, base);
    if (u.origin !== base || u.pathname.startsWith('//')) return fallback;
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}
