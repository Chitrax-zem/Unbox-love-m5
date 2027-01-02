import { storefrontResponse } from '../../../lib/storefront-search';
import { storefrontShell } from '../../../lib/storefront-shell';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deploymentOrigins } from '@/lib/auth/origin';
import { giftOrigin, publishedGift, renderGift, validGiftSlug } from '@/lib/catalogue/sharing';
import { getCatalogueRepo } from '@/server/catalogue';

export const dynamic = 'force-dynamic';

const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
};
const unavailable = (status: 404 | 503) => new Response(
  '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Unbox Love</title><main><h1>' + (status === 404 ? 'Gift unavailable' : 'Please try again soon') +
  '</h1><a href="/preview/index.html#/shop">Browse all gifts</a></main></html>', { status, headers });

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  if (!validGiftSlug(slug)) return unavailable(404);
  try {
    const product = await publishedGift(await getCatalogueRepo(), slug);
    if (!product) return unavailable(404);
    const deployments = deploymentOrigins(process.env, process.env.UL_NETLIFY_DEPLOY_ORIGINS);
    const origin = giftOrigin(request.url, deployments, process.env.APP_ORIGIN);
    const shell = await readFile(join(process.cwd(), 'preview', 'index.html'), 'utf8');
    return storefrontResponse(renderGift(storefrontShell(shell), product, origin), request, 'catalogue');
  } catch {
    console.error('Unable to render a public gift page');
    return unavailable(503);
  }
}
