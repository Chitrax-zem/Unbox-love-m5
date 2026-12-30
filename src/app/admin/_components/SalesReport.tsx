'use client';

import { useState } from 'react';
import { reportCSV, reportRows, type Daily, type ExceptionDay, type Interval } from '@/lib/admin/insights';
import { formatPaise } from '@/lib/admin/rupees';

export function SalesReport({ dates, issues }: {dates:Daily[]; issues:ExceptionDay[]}) {
  const [interval,setIntervalChoice] = useState<Interval>('Weekly');
  const rows = reportRows(dates,issues,interval);
  const first = dates[0]._id;
  const last = dates[dates.length-1]._id;
  function download() {
    const url = URL.createObjectURL(new Blob([reportCSV(rows)],{type:'text/csv;charset=utf-8'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = ['Unbox-Love',interval,first,last].join('-')+'.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  return <details style={{marginTop:16}}>
    <summary style={{cursor:'pointer'}}>Sales reports and CSV download</summary>
    <div className="adm-actions" style={{marginBlock:12}}>
      {(['Daily','Weekly','Monthly'] as const).map(i=>
        <button key={i} type="button" aria-pressed={interval===i} onClick={()=>setIntervalChoice(i)}
          className={interval===i?'adm-btn adm-btn--primary':'adm-btn adm-btn--ghost'}>{i}</button>)}
      <button className="adm-btn" type="button" onClick={download}>Download CSV</button>
    </div>
    <p className="adm-hint">India time · Weeks start Monday. First and last periods cover only selected dates. Order value includes shipping.</p>
    <div style={{maxHeight:380,overflow:'auto'}} tabIndex={0} role="region" aria-label="Report intervals">
      {rows.slice().reverse().map(r=><div key={r._id} style={{borderTop:'1px solid var(--line)',paddingBlock:12}}>
        <strong>{r._id}{r.end!==r._id && ' – '+r.end}</strong>
        <p>{r.orders} paid · {r.units} units · {formatPaise(r.salesPaise+r.shippingPaise)} order value</p>
        <span>{r.cancelled} cancelled · {r.pending} refunds pending · {r.recorded} refunds recorded</span>
      </div>)}
    </div>
  </details>;
}
