import Link from 'next/link';
import { formatPaise } from '@/lib/admin/rupees';
import { listProducts } from '@/lib/admin/service';
import { requireOwnerPage } from '@/server/admin/guard';
import { Denied } from '../../_components/Denied';
import { ProductActions } from '../../_components/ProductActions';
import { EmptyState, ErrorState, Notice, PageHeader, Pager, StatusBadge, StockBadge, Thumb, toParams, type SearchParams } from '../../_components/ui';

export const dynamic = 'force-dynamic';

export default async function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;

  const sp = await searchParams;
  const params = toParams(sp);
  const notice = typeof sp.notice === 'string' ? sp.notice : undefined;

  let result: Awaited<ReturnType<typeof listProducts>>;
  let categories: { id: string; name: string }[] = [];
  try {
    [result, categories] = await Promise.all([listProducts(g.deps.repo, params), g.deps.repo.allCategories()]);
  } catch {
    return (<><PageHeader title="Products" /><ErrorState /></>);
  }

  const filtered = ['q', 'category', 'status', 'stock'].some((k) => params.get(k));
  const header = <PageHeader title="Products" subtitle="Everything in your catalogue, including drafts and archived items." action={<Link className="adm-btn adm-btn--primary" href="/admin/products/new">+ Add product</Link>} />;

  if (!result.ok) {
    return (<>{header}<div className="adm-alert adm-alert--error" role="alert">{result.message} <Link href="/admin/products">Clear filters</Link></div></>);
  }
  const { items, pagination } = result.data;

  return (
    <>
      {header}
      <Notice code={notice} />
      <form method="get" className="adm-filters" role="search" aria-label="Filter products">
        <label className="adm-field adm-field--grow"><span>Search name or SKU</span><input name="q" defaultValue={params.get('q') ?? ''} maxLength={80} placeholder="e.g. rose hamper or FIX-001" /></label>
        <label className="adm-field"><span>Category</span>
          <select name="category" defaultValue={params.get('category') ?? ''}><option value="">All</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </label>
        <label className="adm-field"><span>Status</span>
          <select name="status" defaultValue={params.get('status') ?? ''}><option value="">All</option><option value="published">Published</option><option value="draft">Draft</option><option value="archived">Archived</option></select>
        </label>
        <label className="adm-field"><span>Stock</span>
          <select name="stock" defaultValue={params.get('stock') ?? ''}><option value="">Any</option><option value="in">In stock</option><option value="low">Low stock</option><option value="out">Out of stock</option></select>
        </label>
        <div className="adm-filters__actions"><button className="adm-btn adm-btn--primary" type="submit">Filter</button>{filtered ? <Link className="adm-btn adm-btn--ghost" href="/admin/products">Clear</Link> : null}</div>
      </form>

      {items.length === 0 ? (
        filtered
          ? <EmptyState title="No products match" text="Try a different search or clear the filters." action={<Link className="adm-btn adm-btn--ghost" href="/admin/products">Clear filters</Link>} />
          : <EmptyState title="Your catalogue is empty" text="Add your first product to start building the store." action={<Link className="adm-btn adm-btn--primary" href="/admin/products/new">+ Add product</Link>} />
      ) : (
        <div className="adm-tablewrap">
          <table className="adm-table">
            <thead><tr><th scope="col">Image</th><th scope="col">Product</th><th scope="col">SKU</th><th scope="col">Category</th><th scope="col" className="num">Price</th><th scope="col" className="num">Compare-at</th><th scope="col" className="num">Stock</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id}>
                  <td data-label="Image"><Thumb url={p.images[0]?.url} alt={p.images[0]?.alt} /></td>
                  <td data-label="Product"><Link href={`/admin/products/${p.id}`} className="adm-strong">{p.name}</Link></td>
                  <td data-label="SKU"><code>{p.sku}</code></td>
                  <td data-label="Category">{p.categoryName ?? <span className="adm-muted">—</span>}</td>
                  <td data-label="Price" className="num">{formatPaise(p.pricePaise)}</td>
                  <td data-label="Compare-at" className="num">{p.comparePricePaise ? formatPaise(p.comparePricePaise) : <span className="adm-muted">—</span>}</td>
                  <td data-label="Stock" className="num">{p.stock} <StockBadge status={p.stockStatus} /></td>
                  <td data-label="Status"><StatusBadge status={p.status} /></td>
                  <td data-label="Actions"><ProductActions csrfToken={g.csrfToken} id={p.id} name={p.name} status={p.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager base="/admin/products" params={params} pagination={pagination} />
    </>
  );
}
