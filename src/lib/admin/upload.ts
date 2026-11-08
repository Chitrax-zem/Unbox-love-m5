/**
 * Reads and validates an uploaded image from a multipart request. Pure (Web `Request` only).
 *
 *  - body size is capped WHILE reading (Content-Length alone is not trusted);
 *  - exactly one `file` field; its client-declared type and name are IGNORED;
 *  - the real type comes from the file's own bytes (JPEG / PNG / WebP only; SVG and GIF are refused).
 */
import { ALLOWED_IMAGE_TYPES, MAX_UPLOAD_BYTES, MULTIPART_OVERHEAD_BYTES, type AllowedImageType } from './constants';

export type UploadFailure = { ok: false; status: 400 | 413 | 415; code: string; message: string };
export type UploadSuccess = { ok: true; bytes: Uint8Array; type: AllowedImageType };

const fail = (status: 400 | 413 | 415, code: string, message: string): UploadFailure => ({ ok: false, status, code, message });

export function sniffImageType(b: Uint8Array): AllowedImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'image/png';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

export async function readImageUpload(request: Request, maxBytes: number = MAX_UPLOAD_BYTES): Promise<UploadSuccess | UploadFailure> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data\s*;/i.test(contentType)) return fail(415, 'unsupported_media_type', 'Send the image as multipart/form-data.');
  const limit = maxBytes + MULTIPART_OVERHEAD_BYTES;
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > limit) return fail(413, 'file_too_large', `Images must be ${Math.floor(maxBytes / 1024 / 1024)} MB or smaller.`);

  const reader = request.body?.getReader();
  if (!reader) return fail(400, 'invalid_upload', 'No file was received.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); return fail(413, 'file_too_large', `Images must be ${Math.floor(maxBytes / 1024 / 1024)} MB or smaller.`); }
    chunks.push(value);
  }

  let form: FormData;
  try {
    form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': contentType } }).formData();
  } catch {
    return fail(400, 'invalid_upload', 'The upload could not be read.');
  }
  const files = form.getAll('file');
  if (files.length !== 1 || typeof files[0] === 'string') return fail(400, 'invalid_upload', 'Send exactly one image in the "file" field.');
  const file = files[0] as File;
  if (file.size === 0) return fail(400, 'invalid_upload', 'The file is empty.');
  if (file.size > maxBytes) return fail(413, 'file_too_large', `Images must be ${Math.floor(maxBytes / 1024 / 1024)} MB or smaller.`);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImageType(bytes);
  if (!type) return fail(415, 'unsupported_image_type', 'Only JPEG, PNG and WebP images are accepted.');
  return { ok: true, bytes, type };
}

export { ALLOWED_IMAGE_TYPES };
