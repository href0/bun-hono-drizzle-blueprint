import { appConfig } from '../../config/platform';

/**
 * Bun's argon2id cost parameters for tests (`NODE_ENV === 'test'`): about 1 ms per hash instead of
 * about 120 ms with Bun's defaults (m=64 MiB, t=2), which every other environment keeps. A hash
 * stores its own parameters, so `verifyPassword` accepts both.
 */
const TEST_HASH_OPTIONS = { algorithm: 'argon2id', memoryCost: 256, timeCost: 1 } as const;

/** The cheap cost in tests only; `undefined` is Bun's own default cost. */
export const hashOptionsFor = (
  environment: typeof appConfig.NODE_ENV,
): typeof TEST_HASH_OPTIONS | undefined => (environment === 'test' ? TEST_HASH_OPTIONS : undefined);

/** The only place that hashes a password (R75): login timing and stored hashes use one cost. */
export const hashPassword = (password: string): Promise<string> =>
  Bun.password.hash(password, hashOptionsFor(appConfig.NODE_ENV));

export const verifyPassword = (password: string, hash: string): Promise<boolean> =>
  Bun.password.verify(password, hash);
