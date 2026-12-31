'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { adminFetch } from './api';

// Only the serializable fields passed by the owner page belong on the client.
type Rows = Array<{
  key: string; name: string; stars: number; comment: string; photo?: string;
  state: 'pending' | 'approved' | 'hidden'; revision: number;
}>;
export function Reviews({rows,csrf}:{rows:Rows;csrf:string}) {
  const router = useRouter();
  const [note,setNote] = useState('');
  const [busy,start] = useTransition();
  function change(row:Rows[number], next:'approved'|'hidden') {
    start(async () => {
      const result = await adminFetch(csrf,'POST','/api/admin/reviews',{key:row.key,state:row.state,revision:row.revision,next});
      setNote(result.ok ? row.name+' review '+next+'.' : result.message);
      router.refresh();
    });
  }
  return <>
    <p role="status">{note}</p>
    {!rows.length && <p>No reviews on this page.</p>}
    {rows.map(row => <article key={row.key} className="adm-card" style={{padding:18,marginBottom:16,overflowWrap:'anywhere'}}>
      <h2>{row.name}</h2>
      <strong>{row.stars} / 5 ★ · {row.state}</strong>
      <p>{row.comment}</p>
      {row.photo && <img src={row.photo} alt="Customer upload" style={{maxWidth:'100%',maxHeight:320}}/>}
      <div className="adm-actions">
        {row.state !== 'approved' && <button className="adm-btn" disabled={busy} onClick={()=>change(row,'approved')}>Approve</button>}
        {row.state !== 'hidden' && <button className="adm-btn" disabled={busy} onClick={()=>change(row,'hidden')}>Hide</button>}
      </div>
    </article>)}
  </>;
}
