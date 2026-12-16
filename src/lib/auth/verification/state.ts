/** Checkout gate: only explicitly enrolled new customers require verified email. */
export type EmailGateState = { role: 'customer' | 'owner'; contactVerificationRequired?: boolean; emailVerified?: boolean };
export function needsEmailVerification(user: EmailGateState): boolean {
  return user.role === 'customer' && user.contactVerificationRequired === true && user.emailVerified !== true;
}
