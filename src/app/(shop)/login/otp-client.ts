import { api, problemMap } from '../_components/client';
import { safeRedirectPath } from '../../../lib/auth/redirect';

export type Pending = { email: string; challenge: string; resendAt: number };
type Action =
  | { kind: 'login'; email: string; password: string }
  | { kind: 'register'; email: string; password: string; name: string }
  | { kind: 'confirm'; pending: Pending; code: string }
  | { kind: 'resend'; pending: Pending };
type Result =
  | { kind: 'pending'; pending: Pending }
  | { kind: 'signed'; destination: string }
  | { kind: 'error'; message: string; fields?: Record<string, string> };

type Profile = { id: string; role: string; emailVerified: boolean };
type Reply = { otpRequired?: boolean; challenge?: string; resendAfterSec?: number; verified?: boolean; user?: Profile };

export function secondsLeft(pending: Pending, now: number) {
  return Math.max(0, Math.ceil((pending.resendAt - now) / 1000));
}

function signedUser(user?: Profile): user is Profile {
  return !!user && typeof user.id === 'string' && user.id.length > 0 &&
    (user.role === 'owner' || (user.role === 'customer' && user.emailVerified === true));
}

export async function submitAuth(action: Action, next: string): Promise<Result> {
  const error = (message: string): Result => ({ kind: 'error', message });
  if (action.kind === 'resend' && secondsLeft(action.pending, Date.now()) > 0) {
    return error('Please wait before requesting another code.');
  }
  if (action.kind === 'confirm' && !/^[0-9]{6}$/.test(action.code)) {
    return error('Enter all six digits.');
  }
  const email = 'pending' in action ? action.pending.email : action.email.trim().toLowerCase();
  const path = 'pending' in action ? '/api/auth/verification/' : '/api/auth/';
  const body = 'pending' in action
    ? { email, challenge: action.pending.challenge, ...(action.kind === 'confirm' ? { code: action.code } : {}) }
    : { email, password: action.password, ...(action.kind === 'register' ? { name: action.name } : {}) };
  const r = await api<Reply>('POST', path + action.kind, null, body);
  if (!r.ok) {
    if (r.status === 429) return error('Too many attempts. Please wait and try again later.');
    if (r.status === 401) return error('Incorrect email or password.');
    if (r.status === 400 && action.kind === 'confirm') return error('That code is invalid or expired. Try again or request a new code.');
    if (r.status === 400 && !('pending' in action)) {
      return { kind: 'error', message: 'Please check your details.', fields: problemMap(r.problems) };
    }
    return error('We couldn’t complete your request. Please try again.');
  }

  const data = r.data;
  if (r.status === 202 && action.kind !== 'confirm' && data?.otpRequired === true &&
      typeof data.challenge === 'string' && /^[a-f0-9]{96}$/.test(data.challenge) && data.resendAfterSec === 30) {
    return { kind: 'pending', pending: { email, challenge: data.challenge, resendAt: Date.now() + data.resendAfterSec * 1000 } };
  }

  // Never navigate on a pending response, or before the browser can use the issued cookie.
  if (r.status === 200 && signedUser(data?.user) && !data.otpRequired &&
      (action.kind === 'login' || (action.kind === 'confirm' && data.verified === true && data.user.role === 'customer'))) {
    const me = await api<{ user: Profile; csrfToken: string }>('GET', '/api/auth/me', null);
    if (me.ok && me.status === 200 && signedUser(me.data?.user) && me.data.user.id === data.user.id &&
        me.data.user.role === data.user.role && typeof me.data.csrfToken === 'string' && me.data.csrfToken.length > 0) {
      return { kind: 'signed', destination: safeRedirectPath(next, '/shop') };
    }
    return error('We couldn’t confirm your session. Please sign in again.');
  }
  return error('Unexpected sign-in response. Please sign in again.');
}
