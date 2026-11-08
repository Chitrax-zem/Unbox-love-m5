/**
 * Server-side environment access.
 *
 * STATUS: type-checked, built and started by the owner (Node 22, Next 16.4.3). Behaviour with a
 * valid MONGODB_URI is covered by the unit tests of `@/lib/env-schema`.
 */
import 'server-only';
import { parseEnv, type Env, type EnvProblem, type EnvResult } from '@/lib/env-schema';

export class EnvError extends Error {
  readonly problems: EnvProblem[];
  constructor(problems: EnvProblem[]) {
    // Variable names and fixed reasons only — never values.
    super('Invalid environment configuration: ' + problems.map((p) => `${p.name} ${p.reason}`).join('; '));
    this.name = 'EnvError';
    this.problems = problems;
  }
}

let cached: Env | null = null;

/** Validated environment. Throws EnvError (names only) if anything is missing or malformed. */
export function getEnv(): Env {
  if (cached) return cached;
  const result = parseEnv(process.env);
  if (!result.ok) throw new EnvError(result.problems);
  cached = result.env;
  return cached;
}

/** Non-throwing variant, used by the health check. */
export function checkEnv(): EnvResult {
  return parseEnv(process.env);
}
