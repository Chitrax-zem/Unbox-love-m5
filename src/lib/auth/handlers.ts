/**
 * Framework-free HTTP handlers for the auth API. Route files in src/app/api/auth/** are thin
 * wrappers around these, so status codes, cookies, CSRF and rate limiting are unit-tested without Next.
 *
 * Error body: { error: { code, message, problems? } } — fixed text only. Never any stack trace,
 * database error, password, hash, token or value that the client sent.
 * Every response is `Cache-Control: no-store`.
 */
import { CSRF_HEADER, MAX_BODY_BYTES, RATE_RULES, SESSION_ABSOLUTE_MS } from './constants';
import { csrfTokenForSession, getCurrentUser, requireCsrf, requireOwner, requireUser, sessionTokenFrom } from './authz';
import { serializeClearedSessionCookie, serializeSessionCookie } from './cookies';
import { toSafeUser } from './dto';
import { allowedOriginsOf } from './env';
import { checkRequestOrigin, clientIp } from './origin';
import { HasherBusyError } from './password';
import { checkLimits } from './rate-limit';
import { safeRedirectPath } from './redirect';
import { otpConfirmSchema, otpResendSchema, loginSchema, problemsFrom, registerSchema, type Problem } from './schemas';
import { beginOtpLogin, beginOtpRegistration, completeOtpLogin, revokeToken } from './service';
import { resendOtp, type PendingOtp } from './verification/challenge';
import type { AuthDeps } from './types';

export type ApiResult = { status: number; body: unknown; headers: Record<string, string> };
export type DepsProvider = () => Promise<AuthDeps>;

const BASE_HEADERS = { 'Cache-Control': 'no-store' };

const json = (status: number, body: unknown, extra: Record<string, string> = {}): ApiResult => ({
  status, body, headers: { ...BASE_HEADERS, ...extra },
});
const fail = (status: number, code: string, message: string, problems?: Problem[], extra: Record<string, string> = {}): ApiResult =>
  json(status, { error: { code, message, ...(problems ? { problems } : {}) } }, extra);

const unavailable = () => fail(503, 'unavailable', 'This service is temporarily unavailable. Please try again shortly.');
const csrfFailed = () => fail(403, 'csrf_failed', 'The request could not be verified.');
const unauthenticated = () => fail(401, 'unauthenticated', 'Authentication required.');

function logFailure(where: string, _err: unknown) {
  // Even error.name and error.code can come from external systems.
  console.error('[auth] failure', where);
}

async function run(getDeps: DepsProvider, fn: (deps: AuthDeps) => Promise<ApiResult>): Promise<ApiResult> {
  let deps: AuthDeps;
  try {
    deps = await getDeps(); // missing/invalid configuration or database => safe 503
  } catch (err) {
    logFailure('configuration', err);
    return unavailable();
  }
  try {
    return await fn(deps);
  } catch (err) {
    if (err instanceof HasherBusyError) {
      return fail(503, 'busy', 'The server is busy. Please try again in a moment.', undefined, { 'Retry-After': '2' });
    }
    logFailure('request', err);
    return fail(500, 'server_error', 'Something went wrong. Please try again.');
  }
}

/** Rate limiting FAILS CLOSED: if the shared counter store is unavailable the request is refused. */
async function limited(
  deps: AuthDeps,
  checks: Parameters<typeof checkLimits>[1],
): Promise<ApiResult | null> {
  try {
    const d = await checkLimits(deps.limiter, checks, deps.now().getTime());
    if (d.allowed) return null;
    return fail(429, 'rate_limited', 'Too many attempts. Please try again later.', undefined, { 'Retry-After': String(d.retryAfterSec) });
  } catch (err) {
    logFailure('rate limiter', err);
    return unavailable();
  }
}

type Body = { ok: true; data: unknown } | { ok: false; result: ApiResult };

/** Reads a JSON body with a hard size cap (default: the small auth cap), without trusting Content-Length alone. */
export async function readJsonBody(request: Request, maxBytes: number = MAX_BODY_BYTES): Promise<Body> {
  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return { ok: false, result: fail(415, 'unsupported_media_type', 'Send the request as application/json.') };
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, result: fail(413, 'payload_too_large', 'The request body is too large.') };

  const reader = request.body?.getReader();
  if (!reader) return { ok: false, result: fail(400, 'invalid_json', 'The request body must be valid JSON.') };
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); return { ok: false, result: fail(413, 'payload_too_large', 'The request body is too large.') }; }
    chunks.push(value);
  }
  try {
    return { ok: true, data: JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))) };
  } catch {
    return { ok: false, result: fail(400, 'invalid_json', 'The request body must be valid JSON.') };
  }
}

const sessionCookie = (deps: AuthDeps, token: string) =>
  serializeSessionCookie(token, { secure: deps.config.secureCookies, maxAgeSec: SESSION_ABSOLUTE_MS / 1000 });
const clearedCookie = (deps: AuthDeps) => serializeClearedSessionCookie({ secure: deps.config.secureCookies });

// ---------------------------------------------------------------- register
export function handleRegister(getDeps: DepsProvider, request: Request): Promise<ApiResult> {
  return run(getDeps, async (deps) => {
    if (!checkRequestOrigin(request.headers, allowedOriginsOf(deps.config))) return csrfFailed();

    const ip = clientIp(request.headers, deps.config.trustProxy);
    const limit = await limited(deps, [{ rule: RATE_RULES.registerIp, value: ip }]);
    if (limit) return limit;

    const body = await readJsonBody(request);
    if (!body.ok) return body.result;
    const parsed = registerSchema.safeParse(body.data);
    if (!parsed.success) return fail(400, 'invalid_input', 'Please check the highlighted fields.', problemsFrom(parsed.error));

    const accountLimit = await limited(deps, [{ rule: RATE_RULES.registerAccount, value: parsed.data.email }]);
    if (accountLimit) return accountLimit;
    if (!deps.otp) return unavailable();
    const result = await beginOtpRegistration({ ...deps, otp: deps.otp }, parsed.data);
    return result.kind === 'unavailable' ? unavailable() : pending(result);
  });
}

function pending(result: PendingOtp): ApiResult {
  return json(202, { otpRequired: true, challenge: result.challenge, resendAfterSec: result.resendAfterSec });
}

const badCode = () => fail(400, 'invalid_or_expired', 'The code is invalid or expired. Please try again.');

export function handleResendEmailVerification(getDeps: DepsProvider, request: Request): Promise<ApiResult> {
  return run(getDeps, async (deps) => {
    if (!checkRequestOrigin(request.headers, allowedOriginsOf(deps.config))) return csrfFailed();
    const ip = clientIp(request.headers, deps.config.trustProxy);
    const limit = await limited(deps, [{ rule: RATE_RULES.emailVerifyResendIp, value: ip }]);
    if (limit) return limit;
    const body = await readJsonBody(request);
    if (!body.ok) return body.result;
    const parsed = otpResendSchema.safeParse(body.data);
    if (!parsed.success) return badCode();
    const { email, challenge } = parsed.data;
    const accountLimit = await limited(deps, [{ rule: RATE_RULES.emailVerifyResendUser, value: email }]);
    if (accountLimit) return accountLimit;
    if (!deps.otp?.email) return unavailable();
    return pending(await resendOtp({ ...deps, otp: deps.otp }, email, challenge));
  });
}

export function handleConfirmEmailVerification(getDeps: DepsProvider, request: Request): Promise<ApiResult> {
  return run(getDeps, async (deps) => {
    if (!checkRequestOrigin(request.headers, allowedOriginsOf(deps.config))) return csrfFailed();
    const ip = clientIp(request.headers, deps.config.trustProxy);
    const limit = await limited(deps, [{ rule: RATE_RULES.emailVerifyConfirmIp, value: ip }]);
    if (limit) return limit;
    const body = await readJsonBody(request);
    if (!body.ok) return body.result;
    const parsed = otpConfirmSchema.safeParse(body.data);
    if (!parsed.success) return badCode();
    const { email, challenge, code, next } = parsed.data;
    const accountLimit = await limited(deps, [{ rule: RATE_RULES.emailVerifyConfirmAccount, value: email }]);
    if (accountLimit) return accountLimit;
    if (!deps.otp) return unavailable();
    const result = await completeOtpLogin({ ...deps, otp: deps.otp }, email, challenge, code);
    if (result.kind !== 'signed_in') return badCode();
    await revokeToken(deps, sessionTokenFrom(deps, request));
    return json(200, { verified: true, user: toSafeUser(result.user), redirectTo: safeRedirectPath(next) },
      { 'Set-Cookie': sessionCookie(deps, result.token) });
  });
}

// ---------------------------------------------------------------- login
export function handleLogin(getDeps: DepsProvider, request: Request): Promise<ApiResult> {
  return run(getDeps, async (deps) => {
    if (!checkRequestOrigin(request.headers, allowedOriginsOf(deps.config))) return csrfFailed();

    const ip = clientIp(request.headers, deps.config.trustProxy);
    const ipLimit = await limited(deps, [{ rule: RATE_RULES.loginIp, value: ip }]);
    if (ipLimit) return ipLimit;

    const body = await readJsonBody(request);
    if (!body.ok) return body.result;
    const parsed = loginSchema.safeParse(body.data);
    if (!parsed.success) return fail(400, 'invalid_input', 'Please enter your email and password.', problemsFrom(parsed.error));

    const acctLimit = await limited(deps, [{ rule: RATE_RULES.loginAccount, value: parsed.data.email }]);
    if (acctLimit) return acctLimit;

    const result = await beginOtpLogin(deps, parsed.data);
    if (result.kind === 'otp_required') return pending(result);
    if (result.kind === 'unavailable') return unavailable();
    if (result.kind === 'invalid_credentials') return fail(401, 'invalid_credentials', 'Incorrect email or password.'); // same for unknown email and wrong password

    await revokeToken(deps, sessionTokenFrom(deps, request)); // session fixation defence: old token dies on login
    return json(
      200,
      { user: toSafeUser(result.user), redirectTo: safeRedirectPath(parsed.data.next) },
      { 'Set-Cookie': sessionCookie(deps, result.token) },
    );
  });
}

// ---------------------------------------------------------------- logout
export function handleLogout(getDeps: DepsProvider, request: Request): Promise<ApiResult> {
  return run(getDeps, async (deps) => {
    if (!checkRequestOrigin(request.headers, allowedOriginsOf(deps.config))) return csrfFailed();

    const auth = await getCurrentUser(deps, request);
    if (auth) {
      const bad = requireCsrf(deps, request, auth);
      if (bad) return csrfFailed();
    }
    // Idempotent: with no/invalid session we still clear the cookie. Revoke whatever token was presented.
    await revokeToken(deps, sessionTokenFrom(deps, request));
    return json(200, { ok: true }, { 'Set-Cookie': clearedCookie(deps) });
  });
}

// ---------------------------------------------------------------- me
export function handleMe(getDeps: DepsProvider, request: Request): Promise<ApiResult> {
  return run(getDeps, async (deps) => {
    const auth = await requireUser(deps, request);
    if (!auth.ok) return unauthenticated();
    return json(200, { user: toSafeUser(auth.ctx.user), csrfToken: csrfTokenForSession(deps, auth) });
  });
}

// ---------------------------------------------------------------- authorization probes
/**
 * Minimal endpoints that prove the authorization layer (used by /api/account/session-check and
 * /api/admin/session-check). They expose no data beyond "you are allowed". Milestone 4's real admin
 * routes call `requireOwner` the same way. The CSRF header name is exported for clients.
 */
export function handleAccessCheck(getDeps: DepsProvider, request: Request, level: 'user' | 'owner'): Promise<ApiResult> {
  return run(getDeps, async (deps) => {
    const auth = level === 'owner' ? await requireOwner(deps, request) : await requireUser(deps, request);
    if (!auth.ok) return auth.status === 403 ? fail(403, 'forbidden', 'You do not have permission to do this.') : unauthenticated();
    return json(200, { ok: true, access: level, role: auth.ctx.user.role });
  });
}

export { CSRF_HEADER };
