import { notFound } from 'next/navigation';
import { getProduct } from '@/lib/admin/service';
import { cloudinaryStatus } from '@/server/admin';
import { requireOwnerPage } from '@/server/admin/guard';
import { Denied } from '../../../_components/Denied';
import { ProductForm } from '../../../_components/ProductForm';
import { ErrorState, PageHeader } from '../../../_components/ui';

export const dynamic = 'force-dynamic';

export default async function EditProductPage({ params }: { params: Promise<{ id: string }> }) {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;
  const { id } = await params;

  let res: Awaited<ReturnType<typeof getProduct>>;
  let categories: { id: string; name: string }[];
  try {
    [res, categories] = await Promise.all([getProduct(g.deps.repo, id), g.deps.repo.allCategories().then((l) => l.map((c) => ({ id: c.id, name: c.name })))]);
  } catch {
    return (<><PageHeader title="Edit product" /><ErrorState /></>);
  }
  if (!res.ok) notFound();
  const product = res.data.product;
  return (
    <>
      <PageHeader title={`Edit: ${product.name}`} subtitle={`SKU ${product.sku} · last updated ${new Date(product.updatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })} IST`} />
      <ProductForm csrfToken={g.csrfToken} categories={categories} cloudinaryConfigured={cloudinaryStatus().configured} product={product} />
    </>
  );
}
