import Link from 'next/link';
import { requireOwnerPage } from '@/server/admin/guard';
import { moderationQueue } from '@/server/shop/reviews';
import { Denied } from '../../_components/Denied';
import { PageHeader } from '../../_components/ui';
import { Reviews } from '../../_components/Reviews';

export const dynamic = 'force-dynamic';

export default async function ReviewsPage({searchParams}: { searchParams: Promise<{page?:string}> }) {
  const guard = await requireOwnerPage();
  if (!guard.ok) return <Denied reason={guard.denied} />;
  const n = Number((await searchParams).page);
  const page = Number.isSafeInteger(n) && n > 0 && n <= 100000 ? n : 0;
  const queue = await moderationQueue(page).catch(() => null);
  return <>
    <PageHeader title="Product reviews" subtitle="Pending reviews appear first. Approving publishes the comment, rating and any attached photo."
      action={<Link className="adm-btn" href="/admin">Overview</Link>} />
    {queue ? <Reviews rows={queue.rows} csrf={guard.csrfToken}/> : <p role="alert">Couldn’t load reviews.</p>}
    <nav className="adm-actions">
      {page > 0 && <Link href={'/admin/reviews?page='+(page-1)}>Previous</Link>}
      {queue?.more && <Link href={'/admin/reviews?page='+(page+1)}>Next</Link>}
    </nav>
  </>;
}
