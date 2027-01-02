'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { formatPaise, rupeesToPaise } from '@/lib/admin/rupees';
import type { Campaign, Command, Performance } from '@/lib/shop/coupons';
import { adminFetch } from './api';

function benefit(row: Campaign) {
  if (row.kind === 'delivery') return 'Free delivery';
  return (row.kind === 'percent' ? row.value + '%' : formatPaise(row.value)) + ' off';
}

export function CouponManager({ rows, csrf, now }: { rows: Performance[]; csrf: string; now: number }) {
  const router = useRouter();
  const [kind, setKind] = useState<Campaign['kind']>('percent');
  const [first, setFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const today = new Date(now + 330 * 60000).toISOString().slice(0, 10);

  async function save(command: Command) {
    if (busy) return false;
    setBusy(true);
    setNote('Saving…');
    const r = await adminFetch<{code: string}>(csrf, 'POST', '/api/admin/coupons', command);
    setBusy(false);
    if (!r.ok) { setNote(r.message); return false; }
    setNote(r.data.code + (command.action === 'create' ? ' created.' : command.active ? ' resumed.' : ' paused.'));
    router.refresh();
    return true;
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const val = (key: string) => String(data.get(key) ?? '');
    const min = rupeesToPaise(val('minimum'));
    const off = rupeesToPaise(val('amount'));
    if (!min.ok) return setNote('Minimum spend ' + min.reason);
    if (kind === 'fixed' && (!off.ok || !off.paise)) return setNote('Enter a positive discount in rupees.');
    const value = kind === 'percent' ? Number(val('amount')) : kind === 'fixed' && off.ok ? off.paise : 0;
    if (await save({ action: 'create', code: val('code').trim(), kind, value, through: val('through'),
      firstOnly: first, minimumPaise: min.paise, limit: first ? 1 : Number(val('limit')) })) {
      form.reset(); setKind('percent'); setFirst(false);
    }
  }

  return <div className="adm-offers">
    <form className="adm-card adm-form" onSubmit={create}>
      <h2>New coupon</h2>
      <div className="adm-offer-fields">
        <label className="adm-field"><span>Code</span>
          <input name="code" autoComplete="off" required pattern="[A-Za-z0-9][A-Za-z0-9_\-]{2,23}" minLength={3} maxLength={24} />
          <small>3–24 characters. Start with a letter or digit. Dashes and underscores are allowed.</small>
        </label>
        <label className="adm-field"><span>Offer</span>
          <select value={kind} onChange={e => setKind(e.target.value as Campaign['kind'])}>
            <option value="percent">Percentage off</option><option value="fixed">Fixed amount off</option><option value="delivery">Free delivery</option>
          </select>
        </label>
        {kind !== 'delivery' && <label className="adm-field"><span>{kind === 'percent' ? 'Discount (%)' : 'Discount (₹)'}</span>
          <input key={kind} type="number" name="amount" required min={kind === 'percent' ? 1 : 0.01} max={kind === 'percent' ? 100 : undefined} step={kind === 'percent' ? 1 : 0.01} />
        </label>}
        <label className="adm-field"><span>Minimum before delivery (₹)</span><input name="minimum" type="number" min="0" step="0.01" required defaultValue="0" /></label>
        <label className="adm-field"><span>Valid through (IST)</span><input name="through" type="date" min={today} required /></label>
        <label className="adm-field"><span>Uses per customer</span><input name="limit" type="number" required min="1" max="100" disabled={first} key={String(first)} defaultValue="1" /></label>
      </div>
      <label><input type="checkbox" checked={first} onChange={e => setFirst(e.target.checked)} /> First order only</label>
      <small>One code per order. Pending stock holds count until released. Paid orders count even after a refund. The final total must be at least ₹1.</small>
      <div><button disabled={busy} className="adm-btn adm-btn--primary">Create coupon</button></div>
    </form>
    <p role="status">{note}</p>
    <h2>Coupon performance</h2>
    <p className="adm-hint">All-time paid orders excluding cancellations and pending or completed refunds. Paid amounts include delivery. Pausing a code leaves existing orders unchanged.</p>
    {!rows.length && <p className="adm-card">No coupons yet. Your first code will appear here.</p>}
    {rows.map(c => {
      const expired = c.through < today;
      return <article className="adm-card" key={c.code}>
        <div className="adm-actions">
          <h3>{c.code}</h3><span>{expired ? 'Expired' : c.active ? 'Active' : 'Paused'}</span>
          {!expired && <button className="adm-btn adm-btn--ghost" disabled={busy}
            onClick={() => save({ action: 'toggle', code: c.code, active: !c.active })}>{c.active ? 'Pause' : 'Resume'}</button>}
        </div>
        <p>{benefit(c)} · {c.minimumPaise ? 'Minimum ' + formatPaise(c.minimumPaise) : 'No minimum'} · {c.firstOnly ? 'First order only' : c.limit + ' per customer'} · Through {c.through} IST</p>
        <dl className="adm-offer-fields">
          <div><dt>Paid orders</dt><dd>{c.orders}</dd></div>
          <div><dt>Amount paid</dt><dd>{formatPaise(c.paidPaise)}</dd></div>
          <div><dt>Customer savings</dt><dd>{formatPaise(c.savingsPaise)}</dd></div>
        </dl>
      </article>;
    })}
  </div>;
}
