'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { formatPaise } from '@/lib/admin/rupees';
import { api, sessionCsrf } from '../_components/client';

type Product = { id: string; slug: string; name: string; pricePaise: number; stock: number; images: { url: string; alt: string }[] };

export function ShopGrid() {
  const [items, setItems] = useState<Product[] | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let live = true;
    api<{ items: Product[] }>('GET', '/api/products?limit=48', null).then((r) => { if (!live) return; if (r.ok) setItems(r.data.items); else setError(r.message); });
    return () => { live = false; };
  }, []);

  async function add(p: Product) {
    setBusy(p.id); setNote(null);
    const csrf = await sessionCsrf();
    if (!csrf) { window.location.href = '/login?next=' + encodeURIComponent('/shop'); return; }
    const r = await api('POST', '/api/cart/items', csrf, { productId: p.id, quantity: 1 });
    setBusy('');
    setNote(r.ok ? { kind: 'ok', text: `“${p.name}” added to your cart.` } : { kind: 'error', text: r.message });
  }

  if (error) return <p className="sh-alert sh-alert--error" role="alert">{error}</p>;
  if (!items) return <p className="sh-muted" aria-busy="true">Loading…</p>;
  if (!items.length) return <div className="sh-card sh-empty"><h2>No products yet</h2><p className="sh-muted">Check back soon.</p></div>;
  return (
    <>
      {note ? <p className={`sh-alert sh-alert--${note.kind}`} role="status">{note.text} {note.kind === 'ok' ? <Link href="/cart">View cart</Link> : null}</p> : null}
      <div className="sh-grid">
        {items.map((p) => (
          <article key={p.id} className="sh-card sh-product">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {p.images[0] ? <img src={p.images[0].url} alt={p.images[0].alt} loading="lazy" /> : <div className="sh-noimg" aria-hidden="true">🎁</div>}
            <strong>{p.name}</strong>
            <span className="sh-price">{formatPaise(p.pricePaise)}</span>
            <button className="sh-btn sh-btn--sm" disabled={busy === p.id || p.stock < 1} onClick={() => add(p)}>{p.stock < 1 ? 'Out of stock' : busy === p.id ? 'Adding…' : 'Add to cart'}</button>
          </article>
        ))}
      </div>
    </>
  );
}
