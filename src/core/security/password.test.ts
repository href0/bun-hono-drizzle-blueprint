import { describe, expect, it } from 'bun:test';
import { hashOptionsFor, hashPassword, verifyPassword } from './password';

describe('password security helper', () => {
  it('hashes and successfully verifies a matching password', async () => {
    const raw = 'my-secure-password-123';
    const hash = await hashPassword(raw);

    expect(hash).toStartWith('$argon2id$v=19$m=256,t=1,');
    expect(await verifyPassword(raw, hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
  });

  it('keeps the full argon2id cost everywhere but in tests', async () => {
    for (const environment of ['development', 'production'] as const) {
      expect(hashOptionsFor(environment)).toBeUndefined();
    }
    // eslint-disable-next-line no-restricted-properties -- hashPassword() always hashes for tests here
    const hash = await Bun.password.hash('my-secure-password-123', hashOptionsFor('production'));
    expect(hash).toStartWith('$argon2id$v=19$m=65536,t=2,');
  });
});
