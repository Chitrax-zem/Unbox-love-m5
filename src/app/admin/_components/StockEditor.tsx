'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { adminFetch } from './api';
import { useToasts } from './Toasts';

export function StockEditor({ csrfToken, id, name, stock }: { csrfToken: string; id: string; name: string; stock: number }) {
  const router = useRouter();
  const { notify, region } = useToasts();
  const [value, setValue] = useState(String(stock));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dirty = value.trim() !== String(stock);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!/^\d{1,4}$/.test(value.trim())) { setError('Enter a whole number from 0 to 9999.'); return; }
    setBusy(true); setError('');
    const r = await adminFetch<unknown>(csrfToken, 'PATCH', `/api/admin/inventory/${id}`, { stock: Number(value.trim()), expectedStock: stock });
    setBusy(false);
    if (r.ok) { notify('success', `Stock for “${name}” updated.`); router.refresh(); }
    else { setError(r.problems[0]?.reason ?? r.message); }
  }

  return (
    <form onSubmit={save} className="adm-stockform" noValidate>
      <p className="adm-hint">Available stock only; exclude reserved units.</p>
      <label className="adm-visually-hidden" htmlFor={`stock-${id}`}>Stock for {name}</label>
      <input id={`stock-${id}`} className="adm-input-sm" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? `stock-err-${id}` : undefined} />
      <button type="submit" className="adm-btn adm-btn--primary adm-btn--sm" disabled={busy || !dirty}>{busy ? 'Saving…' : 'Update'}</button>
      {error ? <p className="adm-error" id={`stock-err-${id}`} role="alert">{error}</p> : null}
      {region}
    </form>
  );
}
