import Link from 'next/link';
import { LOW_STOCK_THRESHOLD } from '@/lib/catalogue/constants';
import { QuickFilters } from './ui';

type Props = {
  base: '/admin/products' | '/admin/inventory';
  categories: { id: string; name: string }[];
  params: URLSearchParams;
  total: number;
};

export function CatalogueFilters({ base, categories, params, total }: Props) {
  const filtered = ['q', 'category', 'status', 'stock'].some(k => params.get(k));
  return (
    <>
      <form key={params.toString()} method="get" className="adm-filters" role="search" aria-label="Filter catalogue">
        <label className="adm-field adm-field--grow"><span>Search name or SKU</span>
          <input type="search" name="q" defaultValue={params.get('q') ?? ''} maxLength={80} placeholder="Rose hamper or FIX-001" />
        </label>
        <label className="adm-field"><span>Category</span>
          <select name="category" defaultValue={params.get('category') ?? ''}>
            <option value="">All categories</option>
            {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="adm-field"><span>Status</span>
          <select name="status" defaultValue={params.get('status') ?? ''}>
            <option value="">All</option><option value="active">Exclude archived</option>
            <option value="published">Published</option><option value="draft">Draft</option><option value="archived">Archived</option>
          </select>
        </label>
        <label className="adm-field"><span>Stock</span>
          <select name="stock" defaultValue={params.get('stock') ?? ''}>
            <option value="">Any</option><option value="in">{LOW_STOCK_THRESHOLD + 1}+ units</option>
            <option value="restock">Sold out or low</option>
            <option value="low">Low stock</option><option value="out">Sold out</option>
          </select>
        </label>
        <div className="adm-filters__actions">
          <button className="adm-btn adm-btn--primary" type="submit">Apply</button>
          {filtered && <Link className="adm-btn adm-btn--ghost" href={base}>Clear</Link>}
        </div>
      </form>
      <QuickFilters base={base} params={params} total={total} field="stock" options={[
        ['', 'Any stock'], ['out', 'Sold out'], ['low', 'Low stock'], ['restock', 'Sold out or low'], ['in', `${LOW_STOCK_THRESHOLD + 1}+ units`],
      ]} />
    </>
  );
}
