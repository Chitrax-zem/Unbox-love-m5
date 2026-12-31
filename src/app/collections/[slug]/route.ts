import { storefrontResponse } from '../../../lib/storefront-search';
import { deploymentOrigins } from '@/lib/auth/origin';
import { collectionHTML, giftOrigin, validGiftSlug } from '@/lib/catalogue/sharing';
import { getCatalogueRepo } from '@/server/catalogue';

export const dynamic = 'force-dynamic';

const headers = {
  'Content-Type':'text/html; charset=utf-8',
  'Cache-Control':'no-store',
  'X-Robots-Tag':'noindex, nofollow',
};

function unavailable(status:404|503) {
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unbox Love</title><main><h1>'+
    (status===404?'Collection unavailable':'Please try again soon')+'</h1><a href="/preview/index.html#/shop">Browse all gifts</a></main></html>',{status,headers});
}

export async function GET(request:Request, context:{params:Promise<{slug:string}>}) {
  const {slug} = await context.params;
  const pages = new URL(request.url).searchParams.getAll('page');
  if (!validGiftSlug(slug) || pages.length>1 || !/^[1-9]\d{0,3}$/.test(pages[0] ?? '1')) return unavailable(404);
  try {
    const origins = deploymentOrigins(process.env,process.env.UL_NETLIFY_DEPLOY_ORIGINS);
    const origin = giftOrigin(request.url,origins,process.env.APP_ORIGIN);
    const html = await collectionHTML(await getCatalogueRepo(),origin,slug,Number(pages[0] ?? 1));
    return html ? storefrontResponse(html, request, 'catalogue') : unavailable(404);
  } catch {
    return unavailable(503);
  }
}
