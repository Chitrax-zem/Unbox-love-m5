'use client';
import { useState } from 'react';
import type { GiftEnquiry, GiftStatus } from '@/lib/shop/enquiries';
import { adminFetch } from './api';

const filters: GiftStatus[] = ['New', 'Contacted', 'Closed'];
const api = '/api/admin/enquiries';

export function GiftInbox({ csrf }: { csrf: string }) {
  const [status, setStatus] = useState<GiftStatus>('New');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<GiftEnquiry[]>([]);
  const [more, setMore] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function load(filter: GiftStatus, n: number, prefix = '') {
    setBusy(true);
    setNotice(prefix + 'Loading…');
    try {
      const res = await fetch(api + '?status=' + filter + '&page=' + n, { cache: 'no-store' });
      if (!res.ok) throw Error();
      const data = await res.json();
      setItems(data.items);
      setStatus(filter);
      setPage(n);
      setMore(data.more);
      setNotice(prefix + (data.items.length ? filter + ' · Page ' + n : 'No enquiries on this page.'));
    } catch {
      setItems([]);
      setMore(false);
      setNotice(prefix + 'Could not load enquiries. Refresh to retry.');
    } finally { setBusy(false); }
  }

  async function move(row: GiftEnquiry, next: GiftStatus) {
    setBusy(true);
    const result = await adminFetch(csrf, 'POST', api, {
      reference: row.reference, version: row.version, status: next,
    });
    if (!result.ok) {
      setNotice(result.message);
      setBusy(false);
      return;
    }
    await load(status, items.length === 1 && page > 1 ? page - 1 : page, 'Moved to ' + next + '. ');
  }

  return <details className="adm-card" style={{ padding: 16, marginBlock: 16, overflowWrap: 'anywhere' }}
    onToggle={e => { if (e.currentTarget.open && !busy && !notice) void load(status, page); }}>
    <summary style={{ cursor: 'pointer' }}>Custom gift enquiries</summary>
    <p>Contact customers directly. Changing status sends no message and creates no order.</p>
    <div className="adm-actions">
      {filters.map(s => <button key={s} className="adm-btn" disabled={busy} aria-pressed={s === status}
        onClick={() => load(s, 1)}>{s}</button>)}
      <button className="adm-btn" disabled={busy} onClick={() => load(status, page)}>Refresh enquiries</button>
    </div>
    <p role="status">{notice}</p>
    {items.map(row => <details key={row.reference} style={{ paddingBlock: 12 }}>
      <summary style={{ cursor: 'pointer' }}>{row.occasion} · {row.name} · Needed by {row.deliveryDate}</summary>
      <p>{row.reference} · Received {new Date(row.created).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</p>
      <p>{row.product || 'Open to suggestions'} · {row.budget || 'Flexible budget'}</p>
      <p style={{ whiteSpace: 'pre-wrap' }}>{row.notes}</p>
      <p><a href={'tel:+91' + row.phone}>{row.phone}</a> · <a href={'mailto:' + encodeURIComponent(row.email).replace('%40', '@')}>{row.email}</a></p>
      <div className="adm-actions">
        {filters.filter(s => s !== status).map(s => <button key={s} disabled={busy} className="adm-btn"
          onClick={() => move(row, s)}>Move to {s}</button>)}
      </div>
    </details>)}
    <div className="adm-actions">
      {page > 1 && <button className="adm-btn" disabled={busy} onClick={() => load(status, page - 1)}>Previous enquiries</button>}
      {more && <button className="adm-btn" disabled={busy} onClick={() => load(status, page + 1)}>More enquiries</button>}
    </div>
  </details>;
}
