import { LOW_STOCK_THRESHOLD, MAX_STOCK } from '@/lib/catalogue/constants';

export type Listing = { id:string; name:string; sku:string; status:string; pricePaise:number };
type Snapshot = { id:string; stock:number; watching:number };

export function stockPlan(items:Listing[], rows:Snapshot[]) {
  const current = new Map(rows.map(row=>[row.id,row]));
  const list = items.flatMap(item=>{
    const row = current.get(item.id);
    if (!row || item.status !== 'published' || row.stock > LOW_STOCK_THRESHOLD) return [];
    const target = Math.min(MAX_STOCK, Math.max(LOW_STOCK_THRESHOLD + 1, row.watching));
    return [{...item, ...row, add:target-row.stock}];
  });
  return list.sort((a,b)=>a.stock-b.stock || b.watching-a.watching || a.sku.localeCompare(b.sku));
}

export function planCSV(list:ReturnType<typeof stockPlan>) {
  const quote = (value:string) => {
    const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'"+value : value;
    return '"'+safe.replace(/"/g,'""')+'"';
  };
  return ['SKU,Product,Available,Watching,Suggested addition,Unit retail INR',
    ...list.map(p=>[quote(p.sku),quote(p.name),p.stock,p.watching,p.add,(p.pricePaise/100).toFixed(2)].join(','))
  ].join('\r\n')+'\r\n';
}
