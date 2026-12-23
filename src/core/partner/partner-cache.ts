import { defineCachePrefix } from '../cache';

const CREDENTIAL = defineCachePrefix('partner-credential');
const NONCE = defineCachePrefix('partner-nonce');

export const PARTNER_CACHE_KEYS = {
  /** Gateway view of a partner credential, by the SHA-256 of its API key. */
  credential: (apiKeyHash: string): string => `${CREDENTIAL}${apiKeyHash}`,
  /** A used signing nonce, per partner (replay protection). */
  nonce: (partnerCode: string, nonce: string): string => `${NONCE}${partnerCode}:${nonce}`,
} as const;

export const PARTNER_CACHE_TTL = {
  /** Gateway lookup of a partner credential; changes invalidate it, the TTL bounds the rest. */
  CREDENTIAL: 60,
  /** An unknown API key: short, so a key issued meanwhile works almost at once. */
  CREDENTIAL_MISS: 15,
} as const;
