// Set only after launch approval. Never derive the public domain from a request.
export function searchOrigin(): string | undefined {
  const origin = process.env.UL_SEARCH_ORIGIN;
  if (process.env.UL_PRODUCTION_STOREFRONT !== 'true' || origin !== process.env.APP_ORIGIN) return;
  if (origin === 'https://unboxlove.in' || origin === 'https://unbox-love-production.netlify.app') return origin;
}

// Only called by the homepage and successful public catalogue responses.
export function storefrontResponse(html: string, request: Request, page: 'home' | 'catalogue'): Response {
  const origin = searchOrigin();
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  const robots = '<meta name="robots" content="noindex, nofollow">';
  if (origin && request && new URL(request.url).origin === origin && html.includes(robots)) {
    const home = page === 'home';
    if (home || html.includes('rel="canonical" href="' + origin + '/')) {
      const tags = ['<meta name="robots" content="index, follow">'];
      if (home) {
        const url = origin + '/';
        tags.push(
          '<link rel="canonical" href="' + url + '">',
          '<meta property="og:type" content="website">',
          '<meta property="og:url" content="' + url + '">',
          '<meta property="og:title" content="Unbox Love | Gift Hampers &amp; Jewellery">',
          '<meta property="og:description" content="Shop gift hampers, jewellery and handmade gifts with delivery across India.">',
          '<script type="application/ld+json">' + JSON.stringify({
            '@context': 'https://schema.org', '@type': 'WebSite', name: 'Unbox Love', url,
          }) + '</script>',
        );
      }
      html = html.replace(robots, tags.join('\n  '));
      headers.set('X-Robots-Tag', 'index, follow');
    }
  }
  return new Response(html, { headers });
}
