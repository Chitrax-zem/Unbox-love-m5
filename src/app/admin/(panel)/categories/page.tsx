import Link from 'next/link';
import { listCategories } from '@/lib/admin/service';
import { requireOwnerPage } from '@/server/admin/guard';
import { CategoryManager } from '../../_components/CategoryManager';
import { Denied } from '../../_components/Denied';
import { ErrorState, PageHeader, Pager, toParams, type SearchParams } from '../../_components/ui';

export const dynamic = 'force-dynamic';

export default async function CategoriesPage({ searchParams }: { searchParams: SearchParams }) {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;
  const params = toParams(await searchParams);

  let res: Awaited<ReturnType<typeof listCategories>>;
  try {
    res = await listCategories(g.deps.repo, params);
  } catch {
    return (<><PageHeader title="Categories" /><ErrorState /></>);
  }
  const header = <PageHeader title="Categories" subtitle="Hidden categories (and their products) are not shown in the store." />;
  if (!res.ok) return (<>{header}<div className="adm-alert adm-alert--error" role="alert">{res.message} <Link href="/admin/categories">Clear search</Link></div></>);

  return (
    <>
      {header}
      <form method="get" className="adm-filters" role="search" aria-label="Search categories">
        <label className="adm-field adm-field--grow"><span>Search categories</span><input name="q" defaultValue={params.get('q') ?? ''} maxLength={80} placeholder="Name or slug" /></label>
        <div className="adm-filters__actions"><button className="adm-btn adm-btn--primary" type="submit">Search</button>{params.get('q') ? <Link className="adm-btn adm-btn--ghost" href="/admin/categories">Clear</Link> : null}</div>
      </form>
      <CategoryManager cloudinaryConfigured={!!g.deps.cloudinary} csrfToken={g.csrfToken} categories={res.data.items} />
      <Pager base="/admin/categories" params={params} pagination={res.data.pagination} />
    </>
  );
}
