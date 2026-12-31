import { storefrontResponse } from '../lib/storefront-search';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { storefrontShell } from '../lib/storefront-shell';

// The build flag is public. Indexing stays disabled until separately approved.
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const headers = { 'X-Robots-Tag': 'noindex, nofollow' };
  if (process.env.UL_PRODUCTION_STOREFRONT !== 'true') {
    return new Response(null, { status: 307, headers: { ...headers, Location: '/preview/index.html' } });
  }
  const source = await readFile(join(process.cwd(), 'preview', 'index.html'), 'utf8');
  return storefrontResponse(storefrontShell(source), request, 'home');
}
