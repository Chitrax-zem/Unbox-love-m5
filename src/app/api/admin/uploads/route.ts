import { handleUploadImage } from '@/lib/admin/handlers';
import { getAdminDeps } from '@/server/admin';

export const dynamic = 'force-dynamic';

/** POST /api/admin/uploads — owner only + CSRF. multipart/form-data with one "file" (JPEG/PNG/WebP, max 4 MB). */
export async function POST(request: Request) {
  const r = await handleUploadImage(getAdminDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
