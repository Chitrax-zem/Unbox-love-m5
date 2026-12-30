'use client';
import Link from 'next/link';
import { useState } from 'react';
import { adminFetch } from './api';

type Ticket = {orderId:string; number:string; topic:string; version:number;
  entries:{by:string; label:string; message:string; at:string}[]};

export function SupportInbox({csrf}:{csrf:string}) {
  const [status,setStatus] = useState('Open');
  const [page,setPage] = useState(1);
  const [rows,setRows] = useState<Ticket[]>([]);
  const [more,setMore] = useState(false);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  async function load(filter:string,n:number, prefix='') {
    setBusy(true);
    setNotice(prefix+'Loading…');
    try {
      const response = await fetch('/api/admin/support?status='+filter+'&page='+n,{cache:'no-store'});
      if (!response.ok) throw Error();
      const data = await response.json();
      setRows(data.items);
      setStatus(filter);
      setPage(n);
      setMore(data.more);
      setNotice(prefix+(data.items.length ? filter+' · Page '+n : 'No requests on this page.'));
    } catch { setNotice(prefix+'Could not refresh. Try again.'); }
    finally { setBusy(false); }
  }
  return <details className="adm-card" style={{padding:16,marginBlock:16,overflowWrap:'anywhere'}}
    onToggle={e=>{if(e.currentTarget.open && !notice && !busy) void load(status,page);}}>
    <summary style={{cursor:'pointer'}}>Customer support</summary>
    <p>Replies appear on the customer’s order. Handle cancellations and refunds separately.</p>
    <div className="adm-actions">
      {['Open','Reviewing','Resolved'].map(s=><button key={s} disabled={busy} className="adm-btn"
        aria-pressed={s===status} onClick={()=>load(s,1)}>{s}</button>)}
      <button className="adm-btn" disabled={busy} onClick={()=>load(status,page)}>Refresh inbox</button>
    </div>
    <p role="status">{notice}</p>
    {rows.map(t=><details key={t.orderId+'-'+t.version} style={{paddingBlock:12}}>
      <summary style={{cursor:'pointer'}}>{t.number} · {t.topic}</summary>
      <Link href={'/admin/orders/'+t.orderId}>View order</Link>
      {t.entries.map((m,i)=><p key={i} style={{whiteSpace:'pre-wrap'}}><b>{m.by} · {m.label}</b> · {new Date(m.at).toLocaleString('en-IN')}<br/>{m.message}</p>)}
      <form className="adm-form" onSubmit={async e=>{
        e.preventDefault();
        if (busy) return;
        const fields = new FormData(e.currentTarget);
        setBusy(true);
        const res = await adminFetch(csrf,'POST','/api/admin/support',{orderId:t.orderId,version:t.version,
          message:fields.get('message'),status:fields.get('status')});
        if (!res.ok) {setBusy(false); setNotice(res.message); return;}
        await load(status,page,'Reply saved. ');
      }}>
        <label className="adm-field">Customer-visible reply<textarea name="message" required minLength={5} maxLength={700}/></label>
        <label className="adm-field">Request status<select name="status"><option>Reviewing</option><option>Resolved</option></select></label>
        <button disabled={busy} className="adm-btn adm-btn--primary">Save reply</button>
      </form>
    </details>)}
    <div className="adm-actions">
      {page>1 && <button className="adm-btn" disabled={busy} onClick={()=>load(status,page-1)}>Previous requests</button>}
      {more && <button className="adm-btn" disabled={busy} onClick={()=>load(status,page+1)}>More requests</button>}
    </div>
  </details>;
}
