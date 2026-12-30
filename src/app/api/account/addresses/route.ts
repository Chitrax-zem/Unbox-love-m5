import { handleAddresses } from '@/lib/shop/address-book';
import { getAuthDeps } from '@/server/auth';
import { mongoAddressBook } from '@/server/shop/address-book';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function addresses(request: Request) {
  const result = await handleAddresses(getAuthDeps, mongoAddressBook, request);
  return Response.json(result.body, { status: result.status, headers: result.headers });
}

export { addresses as GET, addresses as POST };
