'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { findCustomerOrders } from './orderRead';

export function CustomerLookup() {
  const [result, setResult] = useState<Awaited<ReturnType<typeof findCustomerOrders>> | null>(null);
  const [busy, setBusy] = useState(false);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const term = String(new FormData(event.currentTarget).get('customer') ?? '');
    setBusy(true);
    setResult(null);
    try {
      setResult(await findCustomerOrders(term));
    } catch {
      setResult({ error: 'Could not look up orders. Check your connection and retry.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="adm-card adm-lookup">
      <summary>Find orders by customer</summary>
      <p className="adm-hint">Search all orders by the start of a name, full email or mobile number. List filters don’t apply here.</p>
      <form method="post" role="search" aria-label="Customer orders" autoComplete="off" onSubmit={search} className="adm-find">
        <input type="search" name="customer" aria-label="Customer name, email or mobile" placeholder="Name, email or mobile"
          minLength={3} maxLength={100} required disabled={busy} onChange={() => setResult(null)} />
        <button className="adm-btn adm-btn--primary" disabled={busy}>{busy ? 'Finding…' : 'Find'}</button>
      </form>
      <div role="status">
        {result && ('error' in result ? result.error : !result.items.length ? 'No matching orders.' : (
          <>
            <p className="adm-hint">{result.more ? 'Showing the 10 newest matches.' : 'Newest matches first'}</p>
            {result.items.map(o => (
              <Link key={o.id} prefetch={false} href={`/admin/orders/${o.id}`}>
                <strong>{o.number} · {o.name}</strong><span>{o.date} · {o.status}</span>
              </Link>
            ))}
          </>
        ))}
      </div>
    </details>
  );
}
