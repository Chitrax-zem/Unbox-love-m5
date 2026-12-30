'use client';

export type PackingItem = { name: string; sku: string; quantity: number };

function printSlip(number: string, lines: string[]) {
  // Build a separate document from the packing fields only.
  const frame = document.createElement('iframe');
  frame.className = 'adm-print-frame';
  frame.title = 'Packing slip';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const viewer = frame.contentWindow;
  if (!doc || !viewer) { frame.remove(); return; }
  doc.title = 'Unbox Love';
  doc.body.style.cssText = 'font: 16px/1.5 system-ui; overflow-wrap:anywhere';
  const title = doc.createElement('h2');
  title.textContent = 'Unbox Love · Packing slip · ' + number;
  doc.body.appendChild(title);
  for (const line of lines) {
    const row = doc.createElement('p');
    row.textContent = '□  ' + line;
    row.style.breakInside = 'avoid';
    doc.body.appendChild(row);
  }
  const cleanup = () => frame.remove();
  viewer.addEventListener('afterprint', cleanup, { once: true });
  window.setTimeout(cleanup, 120000);
  viewer.print();
}

export function PackingList({ number, lines, checked, toggle, locked }: {
  number: string; lines: string[]; checked: number[]; toggle: (index: number) => void; locked: boolean;
}) {
  return <fieldset style={{ minWidth: 0, border: '1px solid currentColor', borderRadius: 12, padding: 14 }}>
    <legend>Pack order {number}</legend>
    {lines.map((line, index) => <label key={index} style={{ display: 'flex', gap: 10, paddingBlock: 10, overflowWrap: 'anywhere' }}>
      <input type="checkbox" checked={checked.includes(index)} disabled={locked} onChange={() => toggle(index)} />
      <span>{line}</span>
    </label>)}
    <p role="status">{checked.length} of {lines.length} checked · Checks reset when you leave or reload.</p>
    <button className="adm-btn adm-btn--ghost" type="button" onClick={() => printSlip(number, lines)}>Print packing slip</button>
  </fieldset>;
}
