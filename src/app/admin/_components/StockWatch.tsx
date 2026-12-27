'use client';
import { useEffect, useState } from 'react';
import { LOW_STOCK_THRESHOLD } from '@/lib/catalogue/constants';

import { stockPlan, planCSV, type Listing } from '@/lib/admin/stock-plan';

type Item = Listing & {stock:number};
type Row = {id:string; stock:number; watching:number; log:{at:string; reason:string; delta?:number; balance?:number}[]};
const when = (s:string) => new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'});

export function StockWatch({items}:{items:Item[]}) {
  const [rows,setRows] = useState<Row[]>([]);
  const [note,setNote] = useState('Checking stock…');
  const [tick,setTick] = useState(0);
  useEffect(()=>{
    if (!items.length) return;
    let active = true;
    let busy = false;
    const load = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const response = await fetch('/api/admin/stock-watch?ids='+items.map(p=>p.id).join(','),{cache:'no-store'});
        if (!response.ok) throw Error();
        const data = await response.json();
        if (active) {
          setRows(data.items);
          setNote('Checked '+when(new Date().toISOString())+' IST');
        }
      } catch {
        if (active) { setRows([]); setNote('Could not check stock. Try again.'); }
      } finally { busy=false; }
    };
    void load();
    const timer = setInterval(load,60000);
    document.addEventListener('visibilitychange',load);
    return ()=>{ active=false; clearInterval(timer); document.removeEventListener('visibilitychange',load); };
  },[items,tick]);
  if (!items.length) return null;
  const plan = stockPlan(items,rows);
  const complete = items.every(p=>rows.some(r=>r.id===p.id));
  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([planCSV(plan)], {type:'text/csv;charset=utf-8'}));
    a.download = 'Unbox-Love-restock-page.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  const current = items.map(p=>({p,row:rows.find(r=>r.id===p.id)}));
  const changed = rows.length && current.some(({p,row})=>p.stock!==row?.stock);
  return <section className="adm-card" style={{padding:16,marginBlock:16}}>
    <h2>Stock watch</h2>
    <p className="adm-hint">Checks this page every minute while visible. Expand a gift for its last 20 changes since tracking began.</p>
    <div className="adm-actions"><span role="status">{note}</span>
      <button className="adm-btn" onClick={()=>setTick(tick+1)}>Check now</button></div>
    {!!changed && <p role="alert" className="adm-alert adm-alert--warn">Stock changed since you opened the editor. Reload before adjusting quantities. Unsaved edits will be lost.
      <button className="adm-btn" onClick={()=>location.reload()}>Reload inventory</button></p>}
    {!!rows.length && !changed && complete && <details style={{marginBlock:14,overflowWrap:'anywhere'}}>
      <summary style={{cursor:'pointer'}}>Restock plan · {plan.length} published gifts on this page</summary>
      <p className="adm-hint">For sold-out or low stock, aim for {LOW_STOCK_THRESHOLD+1} units or one per watcher, whichever is higher, within the stock limit. Interest is an estimate. Review before buying.</p>
      {plan.length ? <>
        <ol>{plan.map(p=><li key={p.id} style={{marginBlock:8}}>
          <strong>{p.sku} · {p.name}</strong>
          <div>{p.stock} available · {p.watching} watching · Suggested +{p.add}</div>
        </li>)}</ol>
        <button type="button" className="adm-btn" onClick={download}>Download restock CSV</button>
      </> : <p>No published gifts on this page need restocking.</p>}
    </details>}
    {!!rows.length && current.sort((a,b)=>(a.row?.stock ?? -1)-(b.row?.stock ?? -1)).map(({p,row})=>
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
