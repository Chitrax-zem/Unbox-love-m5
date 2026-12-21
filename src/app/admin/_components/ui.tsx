import Link from 'next/link';
import type { ReactNode } from 'react';
import type { StockStatus } from '@/lib/admin/types';
import type { Pagination } from '@/lib/admin/pagination';

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** First value of each query parameter, as URLSearchParams (the services validate it). */
export function toParams(sp: Record<string, string | string[] | undefined>): URLSearchParams {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const first = Array.isArray(v) ? v[0] : v;
    if (typeof first === 'string') p.set(k, first);
  }
  return p;
}

export function hrefWith(base: string, params: URLSearchParams, change: Record<string, string | null>): string {
  const next = new URLSearchParams(params);
  next.delete('notice');
  for (const [k, v] of Object.entries(change)) {
    if (v === null || v === '') next.delete(k);
    else next.set(k, v);
  }
  const q = next.toString();
  return q ? `${base}?${q}` : base;
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <header className="adm-pagehead">
      <div>
        <h1>{title}</h1>
        {subtitle ? <p className="adm-muted">{subtitle}</p> : null}
      </div>
      {action ? <div className="adm-pagehead__action">{action}</div> : null}
    </header>
  );
}

const STATUS_LABEL: Record<string, string> = { published: 'Published', draft: 'Draft', archived: 'Archived' };
export function StatusBadge({ status }: { status: string }) {
  return <span className={`adm-badge adm-badge--${status}`}>{STATUS_LABEL[status] ?? status}</span>;
}

const STOCK_LABEL: Record<StockStatus, string> = { in_stock: 'In stock', low_stock: 'Low stock', out_of_stock: 'Out of stock' };
export function StockBadge({ status }: { status: StockStatus }) {
  return <span className={`adm-badge adm-badge--${status}`}>{STOCK_LABEL[status]}</span>;
}

export function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="adm-empty">
      <div className="adm-empty__art" aria-hidden="true">🎁</div>
      <h2>{title}</h2>
      <p className="adm-muted">{text}</p>
      {action}
    </div>
  );
}

export function ErrorState({ text = 'This page could not load its data. Nothing was changed. Please try again.' }: { text?: string }) {
  return (
    <div className="adm-alert adm-alert--error" role="alert">
      <strong>Something went wrong.</strong> {text}
    </div>
  );
}

const NOTICES: Record<string, string> = {
  created: 'Product created.', updated: 'Product saved.', deleted: 'Product deleted.',
};
/** Only whitelisted notice codes are rendered (nothing from the URL is echoed). */
export function Notice({ code }: { code: string | undefined }) {
  const text = code ? NOTICES[code] : undefined;
  return text ? <p className="adm-alert adm-alert--ok" role="status">{text}</p> : null;
}

export function Pager({ base, params, pagination }: { base: string; params: URLSearchParams; pagination: Pagination }) {
  if (pagination.totalPages <= 1) {
    return <p className="adm-muted adm-small">{pagination.total} {pagination.total === 1 ? 'item' : 'items'}</p>;
  }
  const { page, totalPages, total } = pagination;
  return (
    <nav className="adm-pager" aria-label="Pagination">
      <span className="adm-muted adm-small">Page {page} of {totalPages} · {total} items</span>
      <span className="adm-pager__links">
        {page > 1 ? <Link className="adm-btn adm-btn--ghost" href={hrefWith(base, params, { page: String(page - 1) })}>← Previous</Link> : <span className="adm-btn adm-btn--ghost" aria-disabled="true">← Previous</span>}
        {page < totalPages ? <Link className="adm-btn adm-btn--ghost" href={hrefWith(base, params, { page: String(page + 1) })}>Next →</Link> : <span className="adm-btn adm-btn--ghost" aria-disabled="true">Next →</span>}
      </span>
    </nav>
  );
}

export function Thumb({ url, alt }: { url?: string; alt?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img className="adm-thumb" src={url} alt={alt ?? ''} loading="lazy" width={48} height={48} /> : <span className="adm-thumb adm-thumb--empty" aria-label="No image">—</span>;
}

export function QuickFilters({ base, params, total, field, options }: {
  base: string; params: URLSearchParams; total: number; field: 'stock' | 'status'; options: [string, string][];
}) {
  return (
    <nav className="adm-quick" aria-label={field === 'stock' ? 'Stock filters' : 'Order status filters'}>
      {options.map(([key, label]) => (
        <Link key={key} aria-current={(params.get(field) || '') === key ? 'page' : undefined}
          href={hrefWith(base, params, { [field]: key, page: null })}>{label}</Link>
      ))}
      <span className="adm-muted adm-small">{total} {total === 1 ? 'result' : 'results'}</span>
    </nav>
  );
}
