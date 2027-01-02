import type { MetadataRoute } from 'next';
import { searchOrigin } from '../lib/storefront-search';

export const dynamic = 'force-dynamic';

// Crawlers must be able to read noindex on excluded pages.
export default function robots(): MetadataRoute.Robots {
  const origin = searchOrigin();
  return {
    rules: { userAgent: '*', allow: '/' },
    ...(origin ? { sitemap: origin + '/sitemap.xml' } : {}),
  };
}
