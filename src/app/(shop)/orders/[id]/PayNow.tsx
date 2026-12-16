'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, pay, type PaymentParams } from '../../_components/client';

/** Re-opens payment for an unpaid, unexpired order. The server returns the Razorpay order it already created. */
export function PayNow({ csrf, orderId, orderNumber, prefill, recovery = false }: { csrf: string; orderId: string; orderNumber: string; recovery?: boolean; prefill: { name: string; contact: string; email: string } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go() {
    setBusy(true); setError('');
    const r = await api<{ payment: PaymentParams }>('POST', `/api/orders/${orderId}/payment`, csrf, {});
    if (!r.ok) { setBusy(false); setError(r.message); router.refresh(); return; }
    const outcome = await pay({ orderId, orderNumber, payment: r.data.payment, csrf, prefill });
    setBusy(false);
    router.replace(`/orders/${orderId}?result=${outcome}`);
    router.refresh();
  }
  return (<>{error ? <p className="sh-alert sh-alert--error" role="alert">{error}</p> : null}<button className="sh-btn" onClick={go} disabled={busy}>{busy ? 'Opening payment…' : recovery ? 'Continue payment' : 'Pay now'}</button></>);
}
