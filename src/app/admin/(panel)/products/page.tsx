import Link from 'next/link';
import { formatPaise } from '@/lib/admin/rupees';
import { catalogueWarnings, listProductsWithCategories } from '@/lib/admin/service';
import { requireOwnerPage } from '@/server/admin/guard';
import { CatalogueFilters } from '../../_components/CatalogueFilters';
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

  let result: Awaited<ReturnType<typeof listProductsWithCategories>>;
  try {
    result = await listProductsWithCategories(g.deps.repo, params);
  } catch {
    return (<><PageHeader title="Products" /><ErrorState /></>);
  }

  const filtered = ['q', 'category', 'status', 'stock'].some((k) => params.get(k));
  const header = <PageHeader title="Products" subtitle="Everything in your catalogue, including drafts and archived items." action={<Link className="adm-btn adm-btn--primary" href="/admin/products/new">+ Add product</Link>} />;

  if (!result.ok) {
    return (<>{header}<div className="adm-alert adm-alert--error" role="alert">{result.message} <Link href="/admin/products">Clear filters</Link></div></>);
  }
  const { items, pagination, categories } = result.data;
  const warnings = catalogueWarnings(items, categories);

  return (
    <>
      {header}
      <Notice code={notice} />
      <CatalogueFilters base="/admin/products" params={params} categories={categories} total={pagination.total} />

      {warnings.length > 0 && (
        <details className="adm-alert adm-alert--warn" style={{ overflowWrap: 'anywhere' }}>
          <summary style={{ cursor: 'pointer' }}>Published gifts to review on this page ({warnings.length})</summary>
          <ul>
            {warnings.map(p => (
              <li key={p.id}>
                <Link href={`/admin/products/${p.id}`}><strong>{p.name} · {p.sku}</strong></Link>
                <div>{p.reasons.join(' ')}</div>
              </li>
            ))}
          </ul>
          <Link href="/admin/categories">Review category visibility</Link>
        </details>
      )}

      {items.length === 0 ? (
        filtered
          ? <EmptyState title="No products match" text="Try a different search or clear the filters." action={<Link className="adm-btn adm-btn--ghost" href="/admin/products">Clear filters</Link>} />
          : <EmptyState title="Your catalogue is empty" text="Add your first product to start building the store." action={<Link className="adm-btn adm-btn--primary" href="/admin/products/new">+ Add product</Link>} />
      ) : (
        <div className="adm-tablewrap">
          <table className="adm-table">
            <thead><tr><th scope="col">Image</th><th scope="col">Product</th><th scope="col">Category</th><th scope="col" className="num">Price</th><th scope="col" className="num">Stock</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id}>
                  <td data-label="Image">
                    <Link href={`/admin/products/${p.id}#img-h`} aria-label={`Edit images for ${p.name}`} className="adm-photo-link">
                      <Thumb url={p.images[0]?.url} alt={p.images[0]?.alt} />
                      {p.images.length} {p.images.length === 1 ? 'photo' : 'photos'}
                    </Link>
                  </td>
                  <td data-label="Product"><div className="adm-product-cell"><Link href={`/admin/products/${p.id}`} className="adm-strong">{p.name}</Link><code>{p.sku}</code></div></td>
                  <td data-label="Category">{p.categoryName ?? <span className="adm-muted">—</span>}</td>
                  <td data-label="Price" className="num"><span><Link className="adm-price-link" href={`/admin/products/${p.id}#price-h`} aria-label={`Edit price for ${p.name}, ${formatPaise(p.pricePaise)}`}>{formatPaise(p.pricePaise)}</Link>
                    {p.comparePricePaise ? <del aria-label="Compare at">{formatPaise(p.comparePricePaise)}</del> : null}
                  </span></td>
                  <td data-label="Stock" className="num">
                    <Link href={`/admin/inventory?q=${encodeURIComponent(p.sku)}`} aria-label={`View inventory for ${p.name}, ${p.stock} available`}>
                      {p.stock} <StockBadge status={p.stockStatus} />
                    </Link>
                  </td>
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
