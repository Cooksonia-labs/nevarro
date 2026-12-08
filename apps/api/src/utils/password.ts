import argon2 from 'argon2';

const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, ARGON2_OPTIONS);
}

/**
 * An argon2id hash of a value nobody can supply, used to make the "no such
 * user" and "OAuth-only account" branches of login cost the same as a real
 * verification.
 *
 * Computed once at module load with the same parameters as a real hash, so the
 * decoy work is identical rather than merely similar.
 */
let decoyHash: Promise<string> | null = null;

/**
 * Burn one password verification against a decoy hash.
 *
 * Login returned a uniform 401 for every failure but not a uniform *latency*:
 * a missing user threw before `verifyPassword` ran (~1ms), while a real account
 * paid argon2's deliberate 19 MiB / 2-pass cost (~40-80ms). A handful of
 * samples separates them, which enumerates accounts — and because the
 * "no password set" branch also returned early, it additionally identified
 * which accounts are OAuth-only, i.e. exactly who to target with a fake
 * "sign in with Google" page.
 */
export async function burnPasswordVerification(plain: string): Promise<void> {
  decoyHash ??= hashPassword('decoy-password-not-in-use');
  await verifyPassword(plain, await decoyHash);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}
