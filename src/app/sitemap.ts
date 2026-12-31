import { searchOrigin } from '../lib/storefront-search';
import type { MetadataRoute } from 'next';
import { getCatalogueRepo } from '@/server/catalogue';
import { giftSitemap } from '@/lib/catalogue/sharing';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = searchOrigin();
  if (!origin) return [];
  const pages = await giftSitemap(await getCatalogueRepo(), origin, true);
  return [{ url: origin + '/' }, ...pages];
}
