import { Product } from '@/server/models/product';
import { formatPaise } from '@/lib/admin/rupees';
import { StockWatch } from '../../_components/StockWatch';
import Link from 'next/link';
import { LOW_STOCK_THRESHOLD } from '@/lib/catalogue/constants';
import { listProductsWithCategories } from '@/lib/admin/service';
import { requireOwnerPage } from '@/server/admin/guard';
import { CatalogueFilters } from '../../_components/CatalogueFilters';
import { Denied } from '../../_components/Denied';
import { StockEditor } from '../../_components/StockEditor';
import { EmptyState, ErrorState, PageHeader, Pager, StatusBadge, StockBadge, Thumb, toParams, type SearchParams } from '../../_components/ui';

export const dynamic = 'force-dynamic';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export default async function InventoryPage({ searchParams }: { searchParams: SearchParams }) {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;
  const params = toParams(await searchParams);

  let res: Awaited<ReturnType<typeof listProductsWithCategories>>;
  try {
    res = await listProductsWithCategories(g.deps.repo, params);
  } catch {
    return (<><PageHeader title="Inventory" /><ErrorState /></>);
  }
  const header = <PageHeader title="Inventory" subtitle={`Low stock means 1–${LOW_STOCK_THRESHOLD} units. Enter available units only. Leave out stock reserved for orders.`} />;
  if (!res.ok) return (<>{header}<div className="adm-alert adm-alert--error" role="alert">{res.message} <Link href="/admin/inventory">Clear filters</Link></div></>);
  const { items, pagination, categories } = res.data;
  const values = await Product.aggregate<{_id:string; units:number; value:number}>([
    { $match: { status: { $in: ['published','draft'] } } },
    { $group: { _id:'$status', units:{$sum:'$stock'}, value:{$sum:{$multiply:['$stock','$pricePaise']}} } },
  ]).option({maxTimeMS:3000}).catch(()=>null);
  const filtered = ['q', 'category', 'status', 'stock'].some((k) => params.get(k));

  return (
    <>
      {header}
      <section className="adm-card" aria-label="Retail stock value" style={{padding:16,marginBlock:16}}>
        <h2>Available stock at retail prices</h2>
        {values ? <div className="adm-insight-grid">
          {['published','draft'].map(status=>{
            const row = values.find(v=>v._id===status);
            return <div key={status} style={{overflowWrap:'anywhere'}}>
              <strong>{status==='published'?'Published':'Drafts'} · {formatPaise(row?.value ?? 0)}</strong>
              <div>{row?.units ?? 0} units</div>
            </div>;
          })}
        </div> : <p>Stock value unavailable. Reload to retry.</p>}
        <p className="adm-hint">All pages at page load, before discounts. Filters apply only below. Archived gifts are excluded.</p>
      </section>
      <CatalogueFilters base="/admin/inventory" params={params} categories={categories} total={pagination.total} />
      <StockWatch items={items.map(({id,name,stock,sku,status,pricePaise}) => ({id,name,stock,sku,status,pricePaise}))} />

      {params.get('stock') === 'restock' && items.length > 0 && (
        <p className="adm-hint">Lowest stock first. Quantities below show how many more units would clear each alert.</p>
      )}
      {items.length === 0 ? (
        <EmptyState title={filtered ? 'Nothing matches' : 'No products yet'} text={filtered ? 'Try different filters.' : 'Add a product to start tracking its stock.'} action={filtered ? <Link className="adm-btn adm-btn--ghost" href="/admin/inventory">Clear filters</Link> : <Link className="adm-btn adm-btn--primary" href="/admin/products/new">+ Add product</Link>} />
      ) : (
        <div className="adm-tablewrap">
          <table className="adm-table">
            <thead><tr><th scope="col">Image</th><th scope="col">Product</th><th scope="col">Stock level</th><th scope="col">Status</th><th scope="col">Update stock</th><th scope="col">Last updated</th></tr></thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id}>
                  <td data-label="Image"><Thumb url={p.images[0]?.url} alt={p.images[0]?.alt} /></td>
                  <td data-label="Product"><div className="adm-product-cell"><Link href={`/admin/products/${p.id}`} className="adm-strong">{p.name}</Link><code>{p.sku}</code></div></td>
                  <td data-label="Stock level"><span><strong>{p.stock}</strong> <StockBadge status={p.stockStatus} />
                    {params.get('stock') === 'restock' && <small className="adm-gap">+{LOW_STOCK_THRESHOLD + 1 - p.stock} to clear alert</small>}
                  </span></td>
                  <td data-label="Status"><StatusBadge status={p.status} /></td>
                  <td data-label="Update stock"><StockEditor key={p.stock} csrfToken={g.csrfToken} id={p.id} name={p.name} stock={p.stock} /></td>
                  <td data-label="Last updated" className="adm-small">{when(p.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager base="/admin/inventory" params={params} pagination={pagination} />
    </>
  );
}
