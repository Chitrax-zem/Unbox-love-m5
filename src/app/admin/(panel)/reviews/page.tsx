import Link from 'next/link';
import { requireOwnerPage } from '@/server/admin/guard';
import { moderationQueue } from '@/server/shop/reviews';
import { Denied } from '../../_components/Denied';
import { PageHeader } from '../../_components/ui';
import { Reviews } from '../../_components/Reviews';

export const dynamic = 'force-dynamic';

export default async function ReviewsPage({searchParams}: { searchParams: Promise<{page?:string;state?:string}> }) {
  const guard = await requireOwnerPage();
  if (!guard.ok) return <Denied reason={guard.denied} />;
  const params = await searchParams;
  const state = params.state === 'approved' || params.state === 'hidden' || params.state === 'pending' ? params.state : undefined;
  const base = '/admin/reviews?' + (state ? 'state='+state+'&' : '');
  const n = Number(params.page);
  const page = Number.isSafeInteger(n) && n > 0 && n <= 100000 ? n : 0;
  const queue = await moderationQueue(page,state).catch(() => null);
  return <>
    <PageHeader title="Product reviews" subtitle="Pending reviews appear first. Approving publishes the comment, rating and any attached photo."
      action={<Link className="adm-btn" href="/admin">Overview</Link>} />
    <nav aria-label="Review status" className="adm-actions">
      {['all','pending','approved','hidden'].map(tab=><Link key={tab} aria-current={(state ?? 'all')===tab?'page':undefined}
        className={(state ?? 'all')===tab?'adm-btn adm-btn--primary':'adm-btn adm-btn--ghost'}
        href={tab==='all'?'/admin/reviews':'/admin/reviews?state='+tab}>{tab[0].toUpperCase()+tab.slice(1)}</Link>)}
    </nav>
    {queue ? <Reviews rows={queue.rows} csrf={guard.csrfToken}/> : <p role="alert">Couldn’t load reviews.</p>}
    <nav className="adm-actions">
      {page > 0 && <Link href={base+'page='+(page-1)}>Previous</Link>}
      {queue?.more && <Link href={base+'page='+(page+1)}>Next</Link>}
    </nav>
  </>;
}
