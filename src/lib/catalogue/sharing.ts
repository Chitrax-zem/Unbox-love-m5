import { MAX_PAGE, MAX_PAGE_SIZE } from './constants';
import type { PublicProduct } from './dto';
import { slugSchema } from './schemas';
import { getPublishedProduct, listPublishedProducts, type CatalogueRepo } from './service';

const escapeHtml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export function giftOrigin(requestUrl: string, deployments: string[], configured?: string): string {
  // Never build canonical links from an arbitrary Host header.
  const origin = new URL(requestUrl).origin;
  const app = configured ? new URL(configured).origin : undefined;
  if (deployments.includes(origin) || origin === app) return origin;
  const fallback = deployments.at(-1) || app;
  if (!fallback || !fallback.startsWith('https://')) throw new Error('Missing storefront origin');
  return fallback;
}

export function validGiftSlug(slug: string) {
  return slug.length <= 100 && slug.trim() === slug && slugSchema.safeParse(slug).success;
}

export async function publishedGift(repo: CatalogueRepo, slug: string) {
  if (!validGiftSlug(slug)) return null;
  const result = await getPublishedProduct(repo, slug);
  return result.ok && result.data.product.slug === slug ? result.data.product : null;
}

export async function giftSitemap(repo: CatalogueRepo, origin: string) {
  const links = new Set<string>();
  for (let page = 1; page <= MAX_PAGE; page++) {
    const result = await listPublishedProducts(repo, new URLSearchParams({
      page: String(page), limit: String(MAX_PAGE_SIZE), sort: 'name',
    }));
    if (!result.ok) throw new Error('Cannot list gifts');
    for (const item of result.data.items) {
      if (validGiftSlug(item.slug)) links.add(origin + '/gifts/' + item.slug);
    }
    if (page >= result.data.pagination.totalPages) return Array.from(links, url => ({ url }));
  }
  throw new Error('Split the gift sitemap before publishing this catalogue');
}

function publicPhoto(url: string) {
  try {
    const u = new URL(url);
    return u.origin === 'https://res.cloudinary.com' && !u.username && !u.password &&
      /^\/[^/]+\/image\/upload\//.test(u.pathname);
  } catch { return false; }
}

export function renderGift(shell: string, p: PublicProduct, origin: string) {
  if (!validGiftSlug(p.slug)) throw new Error('Invalid gift slug');
  const url = origin + '/gifts/' + p.slug;
  const title = p.name + ' — Unbox Love';
  const price = (p.pricePaise / 100).toFixed(2);
  const rupees = '₹' + price.replace(/\.00$/, '');
  const available = p.availability !== 'sold_out';
  const status = available ? 'In stock' : 'Sold out';
  const summary = p.description.trim().replace(/\s+/g, ' ') || p.category.name + ' from Unbox Love';
  const description = Array.from(p.name + ' · ' + rupees + ' · ' + status + '. ' + summary).slice(0, 165).join('');
  const pictures = p.images.filter(image => publicPhoto(image.url));
  const picture = pictures[0];
  const alt = picture?.alt?.trim() || p.name;
  const images = [...new Set(pictures.map(image => image.url))];
  const schema = {
    '@context': 'https://schema.org', '@type': 'Product', name: p.name, url,
    description: summary, image: images.length > 1 ? images : picture?.url, category: p.category.name,
    offers: { '@type': 'Offer', url, priceCurrency: 'INR', price,
      availability: 'https://schema.org/' + (available ? 'InStock' : 'OutOfStock') },
  };
  const e = escapeHtml;
  const tags = [
    '<title>' + e(title) + '</title>',
    '<meta name="description" content="' + e(description) + '">',
    '<link data-gift-meta rel="canonical" href="' + e(url) + '">',
    ...Object.entries({
      'og:site_name': 'Unbox Love', 'og:type': 'product', 'og:locale': 'en_IN',
      'og:url': url, 'og:title': title, 'og:description': description,
      'product:price:amount': price, 'product:price:currency': 'INR',
      ...(picture ? { 'og:image': picture.url, 'og:image:alt': alt } : {}),
    }).map(([name, value]) => '<meta data-gift-meta property="' + name + '" content="' + e(value) + '">'),
    ...Object.entries({
      'twitter:title': title, 'twitter:description': description,
      ...(picture ? { 'twitter:image': picture.url, 'twitter:image:alt': alt } : {}),
    }).map(([name, value]) => '<meta data-gift-meta name="' + name + '" content="' + e(value) + '">'),
    '<meta data-gift-meta name="twitter:card" content="' + (picture ? 'summary_large_image' : 'summary') + '">',
    '<script data-gift-meta type="application/ld+json">' + JSON.stringify(schema).replaceAll('<', '\\u003c') + '</script>',
  ].join('\n  ');
  const photo = picture ? '<div class="pdp-media"><img class="photo" fetchpriority="high" src="' +
    e(picture.url) + '" alt="' + e(alt) + '"></div>' : '';
  const body = '<div class="container"><div class="pdp">' + photo +
    '<div><p class="eyebrow">' + e(p.category.name) + '</p><h1>' + e(p.name) +
    '</h1><p class="pdp-price">' + rupees + '</p><p>' + status + '</p><p>' + e(summary) +
    '</p><a href="/preview/index.html#/shop">Browse all gifts</a></div></div></div>';

  // Reuse the storefront shell, including its original scripts and checkout.
  // Rebase assets before inserting any catalogue content. Keep fragment links local.
  return shell.replaceAll('src="js/', 'src="/preview/js/').replaceAll('href="css/', 'href="/preview/css/')
    .replace('href="mark.svg"', 'href="/preview/mark.svg"')
    .replace('<html ', '<html data-gift="' + p.slug + '" ')
    .replace(/<title>[^<]*<\/title>\s*<meta name="description"[^>]*>/, () => tags)
    .replace(/(<main id="app"[^>]*>)[\s\S]*?<\/main>/, (_, start) => start + body + '</main>');
}
