/**
 * Password hashing with scrypt from Node's built-in `crypto` module (no dependency).
 *
 * Why scrypt and not Argon2id: Node 22 has no built-in Argon2, and a native package can't be
 * installed/verified in every environment this project is built in. scrypt is memory-hard and is
 * OWASP's recommended alternative when Argon2id is unavailable. The parameters are stored inside
 * each hash string (PHC-style), so moving to Argon2id later only means adding a second verifier
 * and rehashing on login (`needsRehash`); nothing else changes.
 *
 * Default cost = OWASP minimum for scrypt: N=2^17 (128 MiB), r=8, p=1.
 * Hash format:  $scrypt$ln=17,r=8,p=1$<salt base64url>$<key base64url>
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export type ScryptParams = { ln: number; r: number; p: number; keyLen: number; saltLen: number };

export const DEFAULT_SCRYPT_PARAMS: ScryptParams = { ln: 17, r: 8, p: 1, keyLen: 32, saltLen: 16 };

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  /** Never throws: a malformed stored hash simply fails verification. */
  verify(password: string, stored: string): Promise<boolean>;
  needsRehash(stored: string): boolean;
}

const FORMAT = /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9_-]{8,64})\$([A-Za-z0-9_-]{16,128})$/;

function derive(password: string, salt: Buffer, ln: number, r: number, p: number, keyLen: number): Promise<Buffer> {
  const N = 2 ** ln;
  return new Promise((resolve, reject) => {
    // NFKC: the same password typed on different keyboards/IMEs hashes identically.
    scrypt(password.normalize('NFKC'), salt, keyLen, { N, r, p, maxmem: 256 * N * r }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

export function createScryptHasher(params: ScryptParams = DEFAULT_SCRYPT_PARAMS): PasswordHasher {
  return {
    async hash(password) {
      const salt = randomBytes(params.saltLen);
      const key = await derive(password, salt, params.ln, params.r, params.p, params.keyLen);
      return `$scrypt$ln=${params.ln},r=${params.r},p=${params.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
    },
    async verify(password, stored) {
      const m = FORMAT.exec(stored);
      if (!m) return false;
      const ln = Number(m[1]), r = Number(m[2]), p = Number(m[3]);
      // Bounds protect against a tampered record forcing enormous work (ln=18 is 256 MiB at r=8).
      if (ln < 10 || ln > 18 || r < 1 || r > 16 || p < 1 || p > 4) return false;
      const salt = Buffer.from(m[4], 'base64url');
      const expected = Buffer.from(m[5], 'base64url');
      try {
        const actual = await derive(password, salt, ln, r, p, expected.length);
        return actual.length === expected.length && timingSafeEqual(actual, expected);
      } catch {
        return false;
      }
    },
    needsRehash(stored) {
      const m = FORMAT.exec(stored);
      if (!m) return true;
      return Number(m[1]) < params.ln || Number(m[2]) < params.r || Number(m[3]) < params.p;
    },
  };
}

/** Thrown when too many hashes are already running/queued; the HTTP layer answers 503 + Retry-After. */
export class HasherBusyError extends Error {
  constructor() { super('password hashing is busy'); this.name = 'HasherBusyError'; }
}

/**
 * Bounds memory: every scrypt run at the default cost holds ~128 MiB, so unlimited concurrent
 * logins/registrations could exhaust a serverless instance. At most `maxConcurrent` hashes run at
 * once, up to `maxQueue` wait (FIFO), and anything beyond that fails fast with HasherBusyError
 * instead of piling up. The limit is per process/instance; the DB-backed rate limiter bounds the
 * total attempt rate across instances.
 */
export function limitConcurrency(inner: PasswordHasher, opts: { maxConcurrent: number; maxQueue: number } = { maxConcurrent: 2, maxQueue: 6 }): PasswordHasher {
  let running = 0;
  const waiting: (() => void)[] = [];
  async function slot<T>(work: () => Promise<T>): Promise<T> {
    if (running >= opts.maxConcurrent) {
      if (waiting.length >= opts.maxQueue) throw new HasherBusyError();
      await new Promise<void>((resolve) => waiting.push(resolve)); // the finishing task hands its slot over
    } else {
      running += 1;
    }
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next(); // slot passes directly to the next waiter; `running` stays the same
      else running -= 1;
    }
  }
  return {
    hash: (p) => slot(() => inner.hash(p)),
    verify: (p, s) => slot(() => inner.verify(p, s)),
    needsRehash: (s) => inner.needsRehash(s),
  };
}

/** Production hasher: OWASP-minimum cost, at most 2 concurrent hashes (~256 MiB) and 6 queued per instance. */
export const defaultHasher: PasswordHasher = limitConcurrency(createScryptHasher());
