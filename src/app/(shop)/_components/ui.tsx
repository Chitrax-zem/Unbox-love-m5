import type { ReactNode } from 'react';

const LABEL: Record<string, string> = {
  pending_payment: 'Awaiting payment', confirmed: 'Confirmed', processing: 'Processing', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Expired (not paid in time)',
  pending: 'Payment pending', paid: 'Paid', failed: 'Payment failed',
};
export const labelOf = (s: string) => LABEL[s] ?? s;
export function Badge({ value }: { value: string }) { return <span className={`sh-badge sh-badge--${value}`}>{labelOf(value)}</span>; }
export function Empty({ title, children }: { title: string; children?: ReactNode }) { return <div className="sh-card sh-empty"><h2>{title}</h2>{children}</div>; }
export const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) + ' IST';
