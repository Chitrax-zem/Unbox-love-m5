import type { MetadataRoute } from 'next';
import { getCatalogueRepo } from '@/server/catalogue';
import { giftSitemap } from '@/lib/catalogue/sharing';

export const dynamic = 'force-dynamic';

// Launch gate. Keep disabled until the owner approves the public domain,
// removes storefront noindex directives and advertises the sitemap in robots.ts.
const launchOrigin: string | undefined = undefined;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!launchOrigin) return [];
  return giftSitemap(await getCatalogueRepo(), launchOrigin, true);
}
