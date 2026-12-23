import { describe, expect, it } from 'bun:test';
import { CACHE_PREFIX, defineCachePrefix } from './cache-keys';

describe('defineCachePrefix (D103)', () => {
  it('returns the prefix once and refuses it a second time', () => {
    expect(defineCachePrefix('cache-keys-test')).toBe('cache-keys-test:');
    expect(() => defineCachePrefix('cache-keys-test')).toThrow('"cache-keys-test:" is already');
  });

  it('refuses every prefix of the platform', () => {
    for (const prefix of Object.values(CACHE_PREFIX)) {
      expect(() => defineCachePrefix(prefix.slice(0, -1))).toThrow('already defined');
    }
  });

  it('refuses a name that is not kebab-case, a separator included', () => {
    for (const name of ['', 'Orders', 'order_items', 'orders:', 'a--b', '-a', '1a']) {
      expect(() => defineCachePrefix(name)).toThrow('must be kebab-case');
    }
  });
});
