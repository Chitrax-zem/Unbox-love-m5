'use client';

import { useRef } from 'react';
import type { Gift } from '@/lib/shop/types';
import { GiftCard } from '@/app/_components/GiftCard';

export function PrintGiftCard({ card }: { card: Pick<Gift, 'recipient' | 'sender' | 'message'> }) {
  const insert = useRef<HTMLDivElement>(null);
  function print() {
    if (!insert.current) return;
    // A separate blank document keeps order totals, addresses and admin controls out of print.
    const frame = document.createElement('iframe');
    frame.title = 'Gift card print preview';
    frame.className = 'adm-print-frame';
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    const viewer = frame.contentWindow;
    if (!doc || !viewer) { frame.remove(); return; }
    doc.title = 'Unbox Love';
    doc.body.appendChild(insert.current.cloneNode(true));
    const cleanup = () => frame.remove();
    viewer.addEventListener('afterprint', cleanup, { once: true });
    window.setTimeout(cleanup, 120000);
    viewer.print();
  }
  return <>
    <div ref={insert}><GiftCard gift={card} /></div>
    <button type="button" className="adm-btn adm-btn--primary" onClick={print}>Print gift card</button>
  </>;
}
