/** Browser-side helpers for the owner API. The CSRF token is passed in (rendered by the server page); no secrets live here. */
import { CSRF_HEADER } from '@/lib/auth/constants';

export type ApiProblem = { field: string; reason: string };
export type ApiOk<T> = { ok: true; data: T };
export type ApiErr = { ok: false; status: number; code: string; message: string; problems: ApiProblem[] };
export type ApiResult<T> = ApiOk<T> | ApiErr;

async function parse<T>(res: Response): Promise<ApiResult<T>> {
  const json: unknown = await res.json().catch(() => null);
  if (res.ok) return { ok: true, data: json as T };
  const e = (json as { error?: { code?: string; message?: string; problems?: ApiProblem[] } } | null)?.error;
  return { ok: false, status: res.status, code: e?.code ?? 'error', message: e?.message ?? 'Something went wrong. Please try again.', problems: e?.problems ?? [] };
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
    return await parse<T>(res);
  } catch {
    return NETWORK;
  }
}

export async function uploadProductImage(csrf: string, file: File): Promise<ApiResult<{ image: { url: string; publicId: string } }>> {
  try {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/admin/uploads', { method: 'POST', credentials: 'same-origin', headers: { [CSRF_HEADER]: csrf }, body: form });
    return await parse<{ image: { url: string; publicId: string } }>(res);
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
