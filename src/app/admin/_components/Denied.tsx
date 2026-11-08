import Link from 'next/link';

export function Denied({ reason }: { reason: 'forbidden' | 'unavailable' }) {
  return (
    <main className="adm-center">
      <div className="adm-card adm-card--narrow">
        <h1>{reason === 'forbidden' ? 'Access denied' : 'Temporarily unavailable'}</h1>
        <p className="adm-muted">
          {reason === 'forbidden'
            ? 'This area is only for the store owner. Your account does not have access.'
            : 'The dashboard could not reach its services (configuration or database). Nothing was changed. Please try again shortly.'}
        </p>
        <p><Link className="adm-btn adm-btn--ghost" href="/preview/index.html">Back to the store</Link></p>
      </div>
    </main>
  );
}
