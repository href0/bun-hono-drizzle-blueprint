import { describe, expect, it } from 'bun:test';
import { FOREIGN_KEYS } from '../../../../test/helpers/file-storage-contract';
import { nowInstant } from '../../../utils/datetime.util';
import { assertStorageKey, newStorageKey } from './storage-key';

describe('storage keys', () => {
  it('are made by month and never repeat', () => {
    const month = nowInstant().toString().slice(0, 7).replace('-', '/');
    const keys = new Set(Array.from({ length: 1000 }, newStorageKey));
    expect(keys.size).toBe(1000);
    for (const key of keys) {
      expect(key).toStartWith(`${month}/`);
      expect(assertStorageKey(key)).toBe(key);
    }
  });

  it('leave room for a folder in front of them (a tenant), and nothing else', () => {
    expect(assertStorageKey(`tenants/t1/${newStorageKey()}`)).toStartWith('tenants/');
    for (const key of FOREIGN_KEYS) expect(() => assertStorageKey(key)).toThrow('storage key');
  });
});
