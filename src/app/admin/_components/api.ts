/** Browser-side helpers for the owner API. The CSRF token is passed in (rendered by the server page); no secrets live here. */
import { CSRF_HEADER } from '@/lib/auth/constants';

export type ApiProblem = { field: string; reason: string };
export type ApiOk<T> = { ok: true; data: T };
export type ApiErr = { ok: false; status: number; code: string; message: string; problems: ApiProblem[] };
export type ApiResult<T> = ApiOk<T> | ApiErr;

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const hasText = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

// A proxy can return a success status with HTML, or an incomplete JSON reply.
// Only confirm a catalogue change when the response identifies the right record.
function confirmed(data: unknown, method: string, url: string) {
  if (url === '/api/admin/uploads') {
    return isObject(data) && isObject(data.image) && hasText(data.image.url) && hasText(data.image.publicId);
  }
  const route = /^\/api\/admin\/(products|inventory|categories)(?:\/([^/]+))?$/.exec(url);
  if (!route) return true;
  if (!isObject(data)) return false;
  const [, group, id] = route;
  if (method === 'DELETE') return !!id && data.id === id && (group === 'categories' || data.deleted === true);
  const record = group === 'categories' ? data.category : data.product;
  return isObject(record) && hasText(record.id) && (!id || record.id === id);
}

async function parse<T>(res: Response, method: string, url: string): Promise<ApiResult<T>> {
  const json: unknown = await res.json().catch(() => null);
  if (res.ok) {
    if (confirmed(json, method, url)) return { ok: true, data: json as T };
    return { ok: false, status: res.status, code: 'unconfirmed', problems: [],
      message: 'Could not confirm this change. Check the catalogue before trying again.' };
  }
  const error = isObject(json) && isObject(json.error) ? json.error : {};
  const problems = Array.isArray(error.problems) ? error.problems.filter((p): p is ApiProblem =>
    isObject(p) && hasText(p.field) && hasText(p.reason)) : [];
  return { ok: false, status: res.status, code: hasText(error.code) ? error.code : 'error',
    message: hasText(error.message) ? error.message : 'Something went wrong. Please try again.', problems };
}

const NETWORK: ApiErr = { ok: false, status: 0, code: 'network', message: 'Network error. Check your connection and try again.', problems: [] };

export async function adminFetch<T>(csrf: string, method: 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', [CSRF_HEADER]: csrf },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return await parse<T>(res, method, url);
  } catch {
    return NETWORK;
  }
}

export async function uploadProductImage(csrf: string, file: File): Promise<ApiResult<{ image: { url: string; publicId: string } }>> {
  try {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/admin/uploads', { method: 'POST', credentials: 'same-origin', headers: { [CSRF_HEADER]: csrf }, body: form });
    return await parse<{ image: { url: string; publicId: string } }>(res, 'POST', '/api/admin/uploads');
  } catch {
    return NETWORK;
  }
}

/** field -> first reason, for showing messages beside inputs. */
export function problemMap(problems: ApiProblem[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of problems) if (!(p.field in out)) out[p.field] = p.reason;
  return out;
}

export function slugify(input: string): string {
  return input.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
}
