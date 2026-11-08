import type { Problem } from '../catalogue/schemas';

export type Fail = { ok: false; kind: 'invalid' | 'not_found' | 'conflict' | 'upstream' | 'unavailable'; code: string; message: string; problems?: Problem[] };
export type Done<T> = { ok: true; data: T };
export type Result<T> = Done<T> | Fail;

export const done = <T>(data: T): Done<T> => ({ ok: true, data });
export const invalid = (problems: Problem[], code = 'invalid_input', message = 'Some fields need attention.'): Fail => ({ ok: false, kind: 'invalid', code, message, problems });
export const notFound = (what = 'Order'): Fail => ({ ok: false, kind: 'not_found', code: 'not_found', message: `${what} not found.` });
export const conflict = (code: string, message: string, problems?: Problem[]): Fail => ({ ok: false, kind: 'conflict', code, message, ...(problems ? { problems } : {}) });
export const upstream = (code: string, message: string): Fail => ({ ok: false, kind: 'upstream', code, message });
export const unavailable = (code: string, message: string): Fail => ({ ok: false, kind: 'unavailable', code, message });
