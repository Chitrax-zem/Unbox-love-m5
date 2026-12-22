import type { MetadataRoute } from 'next';

// Let crawlers read the noindex directives. Keep the preview sitemap unadvertised.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: '/' } };
}
