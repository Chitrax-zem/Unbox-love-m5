import { cloudinaryStatus } from '@/server/admin';
import { requireOwnerPage } from '@/server/admin/guard';
import { Denied } from '../../../_components/Denied';
import { ProductForm } from '../../../_components/ProductForm';
import { ErrorState, PageHeader } from '../../../_components/ui';

export const dynamic = 'force-dynamic';

export default async function NewProductPage() {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;
  let categories: { id: string; name: string }[];
  try {
    categories = (await g.deps.repo.allCategories()).map((c) => ({ id: c.id, name: c.name }));
  } catch {
    return (<><PageHeader title="Add product" /><ErrorState /></>);
  }
  return (
    <>
      <PageHeader title="Add product" subtitle="Drafts can be saved without images; published products need at least one." />
      <ProductForm csrfToken={g.csrfToken} categories={categories} cloudinaryConfigured={cloudinaryStatus().configured} />
    </>
  );
}
