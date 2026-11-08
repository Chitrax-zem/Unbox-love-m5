import Link from 'next/link';
import { LOW_STOCK_THRESHOLD } from '@/lib/catalogue/constants';
import { listProducts } from '@/lib/admin/service';
import { requireOwnerPage } from '@/server/admin/guard';
import { Denied } from '../../_components/Denied';
import { StockEditor } from '../../_components/StockEditor';
import { EmptyState, ErrorState, PageHeader, Pager, StatusBadge, StockBadge, Thumb, toParams, type SearchParams } from '../../_components/ui';

export const dynamic = 'force-dynamic';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export default async function InventoryPage({ searchParams }: { searchParams: SearchParams }) {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;
  const params = toParams(await searchParams);

  let res: Awaited<ReturnType<typeof listProducts>>;
  let categories: { id: string; name: string }[] = [];
  try {
    [res, categories] = await Promise.all([listProducts(g.deps.repo, params), g.deps.repo.allCategories()]);
  } catch {
    return (<><PageHeader title="Inventory" /><ErrorState /></>);
  }
  const header = <PageHeader title="Inventory" subtitle={`Low stock means 1–${LOW_STOCK_THRESHOLD} units. Orders do not change stock yet (that arrives with checkout).`} />;
  if (!res.ok) return (<>{header}<div className="adm-alert adm-alert--error" role="alert">{res.message} <Link href="/admin/inventory">Clear filters</Link></div></>);
  const { items, pagination } = res.data;
  const filtered = ['q', 'category', 'status', 'stock'].some((k) => params.get(k));

  return (
    <>
      {header}
      <form method="get" className="adm-filters" role="search" aria-label="Filter inventory">
        <label className="adm-field adm-field--grow"><span>Search name or SKU</span><input name="q" defaultValue={params.get('q') ?? ''} maxLength={80} /></label>
        <label className="adm-field"><span>Category</span>
          <select name="category" defaultValue={params.get('category') ?? ''}><option value="">All</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </label>
        <label className="adm-field"><span>Stock</span>
          <select name="stock" defaultValue={params.get('stock') ?? ''}><option value="">Any</option><option value="in">In stock</option><option value="low">Low stock</option><option value="out">Out of stock</option></select>
        </label>
        <label className="adm-field"><span>Status</span>
          <select name="status" defaultValue={params.get('status') ?? ''}><option value="">All</option><option value="active">Active (not archived)</option><option value="published">Published</option><option value="draft">Draft</option><option value="archived">Archived</option></select>
        </label>
        <div className="adm-filters__actions"><button className="adm-btn adm-btn--primary" type="submit">Filter</button>{filtered ? <Link className="adm-btn adm-btn--ghost" href="/admin/inventory">Clear</Link> : null}</div>
      </form>

      {items.length === 0 ? (
        <EmptyState title={filtered ? 'Nothing matches' : 'No products yet'} text={filtered ? 'Try different filters.' : 'Add a product to start tracking its stock.'} action={filtered ? <Link className="adm-btn adm-btn--ghost" href="/admin/inventory">Clear filters</Link> : <Link className="adm-btn adm-btn--primary" href="/admin/products/new">+ Add product</Link>} />
      ) : (
        <div className="adm-tablewrap">
          <table className="adm-table">
            <thead><tr><th scope="col">Image</th><th scope="col">Product</th><th scope="col">SKU</th><th scope="col">Stock level</th><th scope="col">Status</th><th scope="col">Update stock</th><th scope="col">Last updated</th></tr></thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id}>
                  <td data-label="Image"><Thumb url={p.images[0]?.url} alt={p.images[0]?.alt} /></td>
                  <td data-label="Product"><Link href={`/admin/products/${p.id}`} className="adm-strong">{p.name}</Link></td>
                  <td data-label="SKU"><code>{p.sku}</code></td>
                  <td data-label="Stock level"><span className="adm-strong">{p.stock}</span> <StockBadge status={p.stockStatus} /></td>
                  <td data-label="Status"><StatusBadge status={p.status} /></td>
                  <td data-label="Update stock"><StockEditor csrfToken={g.csrfToken} id={p.id} name={p.name} stock={p.stock} /></td>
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
