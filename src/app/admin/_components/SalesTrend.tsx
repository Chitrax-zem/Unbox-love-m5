'use client';

import { useState } from 'react';
import { formatPaise } from '@/lib/admin/rupees';
import type { Point } from '@/lib/admin/insights';

export function SalesTrend({ points }: { points: Point[] }) {
  const [metric, setMetric] = useState<'orders' | 'salesPaise'>('salesPaise');
  const [index, setIndex] = useState(points.length - 1);
  const selected = points[index];
  const peak = Math.max(...points.map(p => p[metric]));
  const amount = (n: number) => metric === 'orders' ? String(n) : formatPaise(n);
  return (
    <section className="adm-trend" aria-label="Sales chart">
      <div className="adm-section-title">
        <h3>{points.length === 13 ? '7-day groups' : 'Daily trend'}</h3>
        <div className="adm-switch" role="group" aria-label="Chart metric">
          <button type="button" aria-pressed={metric === 'salesPaise'} onClick={() => setMetric('salesPaise')}>Sales</button>
          <button type="button" aria-pressed={metric === 'orders'} onClick={() => setMetric('orders')}>Orders</button>
        </div>
      </div>
      {!peak ? <p className="adm-muted">No {metric === 'orders' ? 'paid orders' : 'product sales'} in this period.</p> : (
        <>
          <div className="adm-axis">
            <span>{amount(peak)}</span><span>{amount(0)}</span>
            <div className="adm-bars">
              {points.map((p, i) => (
                <button key={p.label} type="button" tabIndex={-1} aria-pressed={index === i} title={p.label + ' · ' + amount(p[metric])}
                  className={index === i ? 'is-selected' : ''} onClick={() => setIndex(i)}>
                  <span style={{ height: (100 * p[metric] / peak) + '%', minHeight: p[metric] ? 2 : 0 }} />
                </button>
              ))}
            </div>
          </div>
          <div className="adm-endpoints"><span>{points[0].label}</span><span>{points[points.length - 1].label}</span></div>
          <div className="adm-cursor">
            <button type="button" aria-label="Previous interval" disabled={!index} onClick={() => setIndex(index - 1)}>‹</button>
            <output aria-live="polite">
              <strong>{selected.label}</strong>
              <span>{formatPaise(selected.salesPaise)} · {selected.orders} paid {selected.orders === 1 ? 'order' : 'orders'}</span>
            </output>
            <button type="button" aria-label="Next interval" disabled={index === points.length - 1} onClick={() => setIndex(index + 1)}>›</button>
          </div>
        </>
      )}
    </section>
  );
}
