/**
 * One-time owner provisioning (pure logic; the CLI in scripts/provision-owner.ts wires it up).
 *
 * There is NO HTTP route for this. Guarantees:
 *   - needs an operator-held setup secret (>= 32 chars, named only in the CLI script and docs) that
 *     the script passes in as a parameter; this module never reads the environment; compared in constant time; mismatch/absence fails with one generic code;
 *   - refuses if an owner already exists (fast check) and, authoritatively, relies on the database's
 *     partial UNIQUE index on role='owner' so concurrent attempts cannot create two;
 *   - never promotes an existing account: an email that is already registered is refused;
 *   - stronger password rule (>= 14 chars); password only ever stored hashed.
 */
import { MIN_SECRET_LENGTH } from './constants';
import { toSafeUser, type SafeUser } from './dto';
import { ownerSetupSchema, problemsFrom, type Problem } from './schemas';
import { safeEqual } from './tokens';
import type { AuthRepo } from './types';
import type { PasswordHasher } from './password';

export type ProvisionResult =
  | { ok: true; user: SafeUser }
  | { ok: false; code: 'setup_not_configured' | 'unauthorized' | 'owner_exists' | 'email_taken' | 'invalid_input'; problems?: Problem[] };

export async function provisionOwner(
  deps: { repo: AuthRepo; hasher: PasswordHasher },
  input: { expectedSecret: string | undefined; providedSecret: string; name: string; email: string; password: string },
): Promise<ProvisionResult> {
  const expected = input.expectedSecret?.trim() ?? '';
  if (expected.length < MIN_SECRET_LENGTH || /[<>]/.test(expected)) return { ok: false, code: 'setup_not_configured' };
  if (!safeEqual(input.providedSecret, expected)) return { ok: false, code: 'unauthorized' };

  const parsed = ownerSetupSchema.safeParse({ name: input.name, email: input.email, password: input.password });
  if (!parsed.success) return { ok: false, code: 'invalid_input', problems: problemsFrom(parsed.error) };

  if ((await deps.repo.countOwners()) > 0) return { ok: false, code: 'owner_exists' };

  const passwordHash = await deps.hasher.hash(parsed.data.password);
  const created = await deps.repo.createOwner({ name: parsed.data.name, email: parsed.data.email, passwordHash });
  if (!created.ok) return { ok: false, code: created.reason };
  return { ok: true, user: toSafeUser(created.user) };
}
