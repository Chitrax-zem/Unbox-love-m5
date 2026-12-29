/**
 * Safe removal of Cloudinary assets that a product no longer uses.
 *
 * Called only AFTER the database write succeeded, so the reference count already excludes the
 * product that just dropped the image. For each candidate public id:
 *
 *   not one of ours (wrong folder / odd id)        -> ignored (never touched)
 *   Cloudinary not configured                      -> PENDING  (kept; cannot delete)
 *   reference lookup failed                        -> PENDING  (kept; safety cannot be proven)
 *   another product still references it            -> RETAINED (kept on purpose; not an error)
 *   Cloudinary confirms deletion (ok / not found)  -> REMOVED
 *   anything else                                  -> PENDING  (kept)
 *
 * It never reports a removal that Cloudinary did not confirm, never throws, and logs only counts
 * and public ids (no secrets, URLs or error text). Residual race: a request that attaches an
 * existing public id to another product in the milliseconds between the reference check and the
 * delete could lose its image; assets are only attached from our own uploads, so this needs the
 * owner to copy an asset id by hand at the same instant (documented in docs/ADMIN.md).
 */
import { destroyImage, isManagedPublicId, type CloudinaryConfig } from './cloudinary';
import type { AdminRepo } from './types';

export type ImageCleanup = { requested: number; removed: number; retainedShared: number; pending: number };
export const NO_CLEANUP: ImageCleanup = { requested: 0, removed: 0, retainedShared: 0, pending: 0 };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export async function cleanupImages(repo: AdminRepo, cfg: CloudinaryConfig | null, publicIds: string[], fetchImpl?: FetchLike): Promise<ImageCleanup> {
  const out: ImageCleanup = { requested: 0, removed: 0, retainedShared: 0, pending: 0 };
  const pendingIds: string[] = [];
  for (const id of new Set(publicIds)) {
    if (!isManagedPublicId(id, cfg?.preview)) continue;
    // Leave preview assets for manual removal, without calling the destroy API.
    if (cfg?.preview) { out.requested += 1; out.pending += 1; continue; }
    out.requested += 1;
    if (!cfg) { out.pending += 1; pendingIds.push(id); continue; }
    let refs: number;
    try {
      refs = await repo.countProductsReferencingImage(id);
    } catch {
      out.pending += 1; pendingIds.push(id); continue; // cannot prove it is unused -> keep it
    }
    if (refs > 0) { out.retainedShared += 1; continue; }
    if (await destroyImage(cfg, id, fetchImpl)) out.removed += 1;
    else { out.pending += 1; pendingIds.push(id); }
  }
  if (pendingIds.length) console.error('[admin] image cleanup pending (assets kept):', pendingIds.join(', '));
  return out;
}
