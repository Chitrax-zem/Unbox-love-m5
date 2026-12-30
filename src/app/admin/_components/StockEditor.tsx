'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';
import { LOW_STOCK_THRESHOLD, MAX_STOCK } from '@/lib/catalogue/constants';
import { adminFetch } from './api';
import { ConfirmDialog } from './ConfirmDialog';

export function StockEditor({ csrfToken, id, name, stock }: { csrfToken: string; id: string; name: string; stock: number }) {
  const router = useRouter();
  const [value, setValue] = useState(String(stock));
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const locked = busy || refreshing || stale;
  const next = Number(value.trim());
  const valid = /^\d+$/.test(value.trim()) && next <= MAX_STOCK;
  const dirty = !valid || next !== stock;
  const reload = () => startRefresh(() => {
    setStale(false);
    setError('');
    setValue(String(stock));
    router.refresh();
  });

  function check(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (locked || !dirty) return;
    if (!valid) { setError(`Enter a whole number from 0 to ${MAX_STOCK}.`); return; }
    setReview(true);
  }

  async function save() {
    if (locked || !review || !valid || !dirty) return;
    setBusy(true);
    const r = await adminFetch<unknown>(csrfToken, 'PATCH', `/api/admin/inventory/${id}`, { stock: next, expectedStock: stock });
    setBusy(false);
    setReview(false);
    if (r.ok) {
      setError('');
      startRefresh(() => router.refresh());
    } else {
      setStale(r.code === 'stock_changed');
      setError(r.problems[0]?.reason ?? r.message);
    }
  }

  return (
    <form onSubmit={check} className="adm-stockform" noValidate>
      <label className="adm-visually-hidden" htmlFor={`stock-${id}`}>Available stock for {name}</label>
      <div className="adm-stepper">
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" aria-label={`Decrease stock for ${name}`}
          disabled={locked || !valid || next === 0} onClick={() => { setError(''); setValue(String(next - 1)); }}>−</button>
        <input id={`stock-${id}`} className="adm-input-sm" inputMode="numeric" disabled={locked} value={value}
          onChange={e => { setError(''); setValue(e.target.value); }} aria-invalid={error ? true : undefined}
          aria-describedby={error ? `stock-err-${id}` : undefined} />
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" aria-label={`Increase stock for ${name}`}
          disabled={locked || !valid || next >= MAX_STOCK} onClick={() => { setError(''); setValue(String(next + 1)); }}>+</button>
      </div>
      {stale ? <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={reload}>Reload stock</button> :
        <button type="submit" className="adm-btn adm-btn--primary adm-btn--sm" disabled={locked || !dirty}>
          {busy || refreshing ? 'Saving…' : 'Review'}
        </button>}
      {!stale && (dirty || stock > 0) && (
        <button type="button" className="adm-stock-shortcut" disabled={locked}
          onClick={() => { setError(''); setValue(dirty ? String(stock) : '0'); }}>
          {dirty ? 'Reset' : 'Mark sold out'}
        </button>
      )}
      {valid && dirty && !error && (
        <span role="status" className="adm-stock-change">{next > stock ? '+' : ''}{next - stock} {Math.abs(next - stock) === 1 ? 'unit' : 'units'}
          {next === 0 ? ' · Sold out' : next <= LOW_STOCK_THRESHOLD ? ' · Low stock' : ''}
        </span>
      )}
      {error && <p className="adm-error" id={`stock-err-${id}`} role="alert">{error}</p>}
      <ConfirmDialog open={review} title="Update available stock?" confirmLabel="Save stock" danger={next === 0}
        onCancel={() => setReview(false)} onConfirm={save} busy={busy}>
        <p><strong>{name}</strong></p>
        <p>Available units will change from <strong>{stock}</strong> to <strong>{next}</strong>.</p>
        {next === 0 && <p className="adm-alert adm-alert--warn">This will mark the product as sold out.</p>}
        <p>Exclude units reserved for existing orders.</p>
      </ConfirmDialog>
    </form>
  );
}
