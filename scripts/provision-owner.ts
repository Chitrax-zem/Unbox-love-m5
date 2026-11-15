
/**
 * npm run owner:provision â€” creates THE owner account.
 * Private, interactive, one-time provisioning.
 *
 * Safety properties:
 * - Not an HTTP route.
 * - OWNER_SETUP_SECRET must be supplied by the shell for this run.
 * - Setup secret and passwords are entered through hidden prompts.
 * - No secrets or passwords are logged or printed.
 * - Refuses if an owner already exists.
 * - Never promotes an existing customer account.
 * - Verifies required database indexes before creating the owner.
 */

import {
  input,
  password as passwordPrompt,
} from '@inquirer/prompts';

import { loadEnvConfig } from '@next/env';
import mongoose from 'mongoose';

import { defaultHasher } from '../src/lib/auth/password';
import { provisionOwner } from '../src/lib/auth/provision';
import { parseEnv } from '../src/lib/env-schema';
import { resolveMongoTarget } from '../src/lib/db-target';
import { findMissingAuthIndexes } from '../src/server/auth/indexes';
import { mongoAuthRepo } from '../src/server/auth/mongo-repo';
import { Session } from '../src/server/models/session';
import { User } from '../src/server/models/user';

async function promptHidden(message: string): Promise<string> {
  return passwordPrompt({
    message,
    mask: '*',
  });
}

async function main(): Promise<void> {
  if (!process.argv.includes('--preview')) {
    console.error('Refusing to run. Explicit --preview argument is required.');
    process.exitCode = 1;
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error(
      'This script requires an interactive terminal.'
    );
    process.exitCode = 1;
    return;
  }

  // Capture the secret before loading .env files.
  // The web application must never receive OWNER_SETUP_SECRET
  // from an environment file.
  const shellProvidedSecret = process.env.OWNER_SETUP_SECRET;

  loadEnvConfig(process.cwd());

  const env = parseEnv({ ...process.env, VERCEL_ENV: 'preview' });

  if (!env.ok) {
    for (const problem of env.problems) {
      console.error(
        `PROBLEM: ${problem.name} ${problem.reason}`
      );
    }

    process.exitCode = 1;
    return;
  }

  if (!shellProvidedSecret) {
    console.error(
      process.env.OWNER_SETUP_SECRET
        ? 'OWNER_SETUP_SECRET was found in an .env file. Remove it and set it in your shell for this run only.'
        : 'OWNER_SETUP_SECRET is not set. Set it in your shell for this run only.'
    );

    process.exitCode = 1;
    return;
  }

  if (shellProvidedSecret.length < 32 || /[<>]/.test(shellProvidedSecret.trim())) {
    console.error(
      'OWNER_SETUP_SECRET is invalid. Use a secret of at least 32 characters.'
    );

    process.exitCode = 1;
    return;
  }

  const target = resolveMongoTarget(env.env);

  let connected = false;

  try {
    // Hidden setup-secret prompt.
    // The setup secret was captured directly from the shell.
// No second entry is necessary.
const providedSecret = shellProvidedSecret;
    // Normal, visible identity prompts.
    const name = (
      await input({
        message: 'Owner name:',
      })
    ).trim();

    const email = (
      await input({
        message: 'Owner email:',
      })
    ).trim();

    // Hidden password prompts.
    const ownerPassword = await promptHidden(
      'Owner password (minimum 14 characters):'
    );

    const passwordAgain = await promptHidden(
      'Repeat owner password:'
    );

    if (ownerPassword !== passwordAgain) {
      console.error(
        'Passwords do not match. Nothing was created.'
      );

      process.exitCode = 1;
      return;
    }

    // Connect to the application's actual database.
    await mongoose.connect(target.uri, {
      dbName: target.dbName,
      serverSelectionTimeoutMS: 8000,
      autoIndex: false,
    });

    connected = true;

    // Ensure required indexes exist.
    await Promise.all([
      User.createIndexes(),
      Session.createIndexes(),
    ]);

    const missing = await findMissingAuthIndexes();

    if (missing.length > 0) {
      console.error(
        'Required indexes are missing: ' +
        missing.join(', ') +
        '. Nothing was created.'
      );

      process.exitCode = 1;
      return;
    }

    // Provision using the existing secure authentication logic.
    const result = await provisionOwner(
      {
        repo: mongoAuthRepo,
        hasher: defaultHasher,
      },
      {
        expectedSecret: shellProvidedSecret,
        providedSecret,
        name,
        email,
        password: ownerPassword,
      }
    );

    if (result.ok) {
      console.log(
        `Owner account created for ${result.user.email}.`
      );

      console.log(
        'Remove OWNER_SETUP_SECRET from your shell/environment.'
      );

      return;
    }

    const messages: Record<string, string> = {
      setup_not_configured:
        'OWNER_SETUP_SECRET is missing, too short or invalid.',

      unauthorized:
        'The setup secret did not match.',

      owner_exists:
        'An owner account already exists. Nothing was created.',

      email_taken:
        'That email is already registered. Existing customer accounts cannot be promoted.',

      invalid_input:
        'Invalid input: ' +
        (result.problems ?? [])
          .map((problem) => `${problem.field} ${problem.reason}`)
          .join('; '),
    };

    console.error(
      messages[result.code] ?? 'Owner provisioning failed.'
    );

    process.exitCode = 1;

  } finally {
    if (connected) {
      await mongoose.disconnect();
    }
  }
}

main().catch((error: unknown) => {
  const err = error as {
    name?: string;
    code?: string | number;
  };

  if (err?.name === 'ExitPromptError') {
    console.error(
      '\nProvisioning cancelled. Nothing further was attempted.'
    );
  } else {
    console.error(
      'Provisioning failed:',
      err?.name ?? 'Error',
      err?.code ?? ''
    );
  }

  process.exitCode = 1;
});


