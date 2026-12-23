export const CACHE_PREFIX = {
  USER: 'user:',
  RBAC: 'rbac:',
  RATE_LIMIT: 'rate-limit:',
  LOGIN_ATTEMPTS: 'login-attempts:',
} as const;

const PREFIX_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const taken = new Set<string>(Object.values(CACHE_PREFIX));

/**
 * The key prefix (`<name>:`) of a module or feature that keeps its keys in its own file, next to
 * the platform's `CACHE_PREFIX` (D103). Throws for a prefix that exists: two owners of one prefix
 * would read and drop each other's entries.
 */
export const defineCachePrefix = <N extends string>(name: N): `${N}:` => {
  if (!PREFIX_NAME.test(name)) throw new Error(`Cache prefix "${name}" must be kebab-case`);
  const prefix = `${name}:` as const;
  if (taken.has(prefix)) throw new Error(`Cache prefix "${prefix}" is already defined`);
  taken.add(prefix);
  return prefix;
};

export const CACHE_TTL = {
  USER_DETAIL: 15 * 60, // 15 minutes in seconds
} as const;

export const CACHE_KEYS = {
  userDetail: (id: string): string => `${CACHE_PREFIX.USER}detail:${id}`,
  /** A user's effective permissions (D53); TTL `RBAC_PERMISSION_CACHE_TTL_SECONDS` (auth config). */
  userPermissions: (userId: string): string => `${CACHE_PREFIX.RBAC}permissions:${userId}`,
  /** One fixed-window counter per limit (`scope`) and caller (`subject`, e.g. the client IP). */
  rateLimit: (scope: string, subject: string): string =>
    `${CACHE_PREFIX.RATE_LIMIT}${scope}:${subject}`,
  /** Failed-login counter per account and client: `emailHash` = sha256 of the normalized email. */
  loginAttempts: (emailHash: string, clientIp: string): string =>
    `${CACHE_PREFIX.LOGIN_ATTEMPTS}${emailHash}:${clientIp}`,
} as const;
