export const EMAIL_TOKEN_TTL_MS = 30 * 60 * 1000;
export const EMAIL_RESEND_COOLDOWN_MS = 60 * 1000;
export const EMAIL_RESEND_USER_LIMIT = { name: 'email-verification-resend-user', limit: 5, windowMs: 60 * 60 * 1000 } as const;
export const EMAIL_RESEND_IP_LIMIT = { name: 'email-verification-resend-ip', limit: 20, windowMs: 60 * 60 * 1000 } as const;
export const EMAIL_CONFIRM_IP_LIMIT = { name: 'email-verification-confirm-ip', limit: 30, windowMs: 15 * 60 * 1000 } as const;
