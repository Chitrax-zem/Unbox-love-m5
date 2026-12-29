import Link from 'next/link';
import { requireOwnerPage } from '@/server/admin/guard';
import { performanceRows } from '@/server/shop/coupons';
import { Denied } from '../../_components/Denied';
import { PageHeader } from '../../_components/ui';
import { CouponManager } from '../../_components/CouponManager';

export const dynamic = 'force-dynamic';

export default async function CouponsPage() {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;
  const rows = await performanceRows().catch(() => null);
  return <>
    <PageHeader title="Coupons" subtitle="Create an offer and track how customers use it."
      action={<Link className="adm-btn" href="/admin">Overview</Link>} />
    {rows ? <CouponManager rows={rows} csrf={g.csrfToken} now={Date.now()} /> :
      <p role="alert">Couldn’t load coupons. Refresh the page to try again.</p>}
  </>;
}
