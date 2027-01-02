import { LOW_STOCK_THRESHOLD, MAX_STOCK } from '@/lib/catalogue/constants';

export type Listing = { id:string; name:string; sku:string; status:string; pricePaise:number };
type Snapshot = { id:string; stock:number; watching:number };

export type InventoryItem = Listing & { stock: number };
export type WatchSnapshot = InventoryItem & { watching: number };

// Compare every field used by the CSV, even if the available quantity stayed the same.
export function matchesInventory(items: InventoryItem[], rows: WatchSnapshot[]) {
  if (items.length !== rows.length) return false;
  const current = new Map(rows.map(row => [row.id, row]));
  return items.every(item => {
    const row = current.get(item.id);
    return row && row.name === item.name && row.sku === item.sku && row.status === item.status &&
      row.pricePaise === item.pricePaise && row.stock === item.stock &&
      Number.isSafeInteger(row.watching) && row.watching >= 0;
  });
}

export function stockPlan(items:Listing[], rows:Snapshot[]) {
  const current = new Map(rows.map(row=>[row.id,row]));
  const list = items.flatMap(item=>{
    const row = current.get(item.id);
    if (!row || item.status !== 'published' || row.stock > LOW_STOCK_THRESHOLD) return [];
    const target = Math.min(MAX_STOCK, Math.max(LOW_STOCK_THRESHOLD + 1, row.watching));
    return [{...item, stock:row.stock, watching:row.watching, add:target-row.stock}];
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
