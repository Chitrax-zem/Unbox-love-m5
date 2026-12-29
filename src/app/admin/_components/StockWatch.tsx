'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LOW_STOCK_THRESHOLD } from '@/lib/catalogue/constants';
import { matchesInventory, stockPlan, planCSV, type InventoryItem, type WatchSnapshot } from '@/lib/admin/stock-plan';

type Row = WatchSnapshot & { log: { at: string; reason: string; delta?: number; balance?: number }[] };
const when = (s:string) => new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'});

function download(csv: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'Unbox-Love-restock-page.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function StockWatch({ items }: { items: InventoryItem[] }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [note, setNote] = useState('Checking stock…');
  const [checking, setChecking] = useState(false);
  const pending = useRef<AbortController | null>(null);

  const check = useCallback(async (reviewedCSV?: string) => {
    if (!items.length || document.hidden || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setChecking(true);
    const timer = setTimeout(() => request.abort(), 15000);
    try {
      const response = await fetch('/api/admin/stock-watch?ids=' + items.map(p => p.id).join(','), {
        cache: 'no-store', signal: request.signal,
      });
      if (!response.ok) throw Error();
      const latest: Row[] = (await response.json()).items;
      if (pending.current !== request) return;
      if (!Array.isArray(latest) || latest.some(row => !row || !Array.isArray(row.log))) throw Error();
      setRows(latest);
      setNote('Checked ' + when(new Date().toISOString()) + ' IST');
      if (reviewedCSV !== undefined && matchesInventory(items, latest)) {
        const csv = planCSV(stockPlan(items, latest));
        if (csv === reviewedCSV) download(csv);
        else setNote('Interest changed. Review the updated quantities and download again.');
      }
    } catch {
      if (pending.current === request) {
        setRows(null);
        setNote('Could not check stock. Try again.');
      }
    } finally {
      clearTimeout(timer);
      if (pending.current === request) {
        pending.current = null;
        setChecking(false);
      }
    }
  }, [items]);

  useEffect(() => {
    setRows(null);
    setNote('Checking stock…');
    const load = () => void check();
    load();
    const timer = setInterval(load, 60000);
    document.addEventListener('visibilitychange', load);
    return () => {
      pending.current?.abort();
      pending.current = null;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [check]);

  if (!items.length) return null;
  const changed = rows !== null && !matchesInventory(items, rows);
  const plan = rows && !changed ? stockPlan(items, rows) : [];
  const current = items.map(p => ({ p, row: rows?.find(r => r.id === p.id) }));
  return <section className="adm-card" style={{padding:16,marginBlock:16}}>
    <h2>Stock watch</h2>
    <p className="adm-hint">Checks this page every minute while visible. Expand a gift for its last 20 changes since tracking began.</p>
    <div className="adm-actions"><span role="status">{note}</span>
      <button type="button" className="adm-btn" disabled={checking} onClick={() => void check()}>
        {checking ? 'Checking…' : 'Check now'}
      </button></div>
    {changed && <p role="alert" className="adm-alert adm-alert--warn">Products or quantities changed. Reload before editing or exporting. Reloading clears unsaved edits.
      <button className="adm-btn" onClick={()=>location.reload()}>Reload inventory</button></p>}
    {rows && !changed && <details style={{marginBlock:14,overflowWrap:'anywhere'}}>
      <summary style={{cursor:'pointer'}}>Restock plan · {plan.length} published {plan.length === 1 ? 'gift' : 'gifts'} on this page</summary>
      <p className="adm-hint">We recheck stock, prices and product details before download.</p>
      <p className="adm-hint">Suggestions aim for {LOW_STOCK_THRESHOLD + 1} units or one per watcher, whichever is higher. Watchers may not buy.</p>
      {plan.length ? <>
        <ol>{plan.map(p=><li key={p.id} style={{marginBlock:8}}>
          <strong>{p.sku} · {p.name}</strong>
          <div>{p.stock} available · {p.watching} watching · Suggested +{p.add}</div>
        </li>)}</ol>
        <button type="button" className="adm-btn" disabled={checking} onClick={() => void check(planCSV(plan))}>Download restock CSV</button>
      </> : <p>No published gifts on this page need restocking.</p>}
    </details>}
    {rows && current.sort((a,b)=>(a.row?.stock ?? -1)-(b.row?.stock ?? -1)).map(({p,row})=>
      <details key={p.id} style={{paddingBlock:8,overflowWrap:'anywhere'}}>
        <summary style={{cursor:'pointer'}}><strong>{p.name}</strong> · {!row ? 'Unavailable' :
          (row.stock===0 ? 'Sold out' : row.stock<=LOW_STOCK_THRESHOLD ? 'Low stock · '+row.stock+' left' : row.stock+' available')}
          {!!row?.watching && ' · '+row.watching+' watching'}</summary>
        {!row?.log.length ? <p>No changes recorded.</p> : <ol>{row.log.slice().reverse().map((entry,i)=>
          <li key={i}>{when(entry.at)} IST · {entry.reason}
            {entry.delta !== undefined && ' · '+(entry.delta>0?'+':'')+entry.delta}
            {entry.balance !== undefined && ' → '+entry.balance+' available'}</li>)}</ol>}
      </details>)}
  </section>;
}
