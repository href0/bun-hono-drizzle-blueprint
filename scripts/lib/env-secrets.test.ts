import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fillGeneratedSecrets } from './env-secrets';

const TEMPLATE = [
  'APP_NAME=x',
  'JWT_SECRET=',
  'PARTNER_SECRET_KEYS=',
  'PARTNER_SECRET_ACTIVE_KEY_ID=',
].join('\n');

describe('fillGeneratedSecrets', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });
  const envFile = (content?: string): string => {
    const root = mkdtempSync(join(tmpdir(), 'env-secrets-'));
    roots.push(root);
    const path = join(root, 'local.env');
    if (content !== undefined) writeFileSync(path, content);
    return path;
  };

  it('fills empty and missing lines the template declares, never an existing value', () => {
    const path = envFile('APP_NAME=x\nJWT_SECRET=mine\nPARTNER_SECRET_KEYS=\n');
    expect(fillGeneratedSecrets(path, TEMPLATE, false)).toEqual([
      'PARTNER_SECRET_KEYS',
      'PARTNER_SECRET_ACTIVE_KEY_ID',
    ]);
    const content = readFileSync(path, 'utf-8');
    expect(content).toContain('JWT_SECRET=mine\n');
    expect(content).toMatch(/^PARTNER_SECRET_KEYS=k1:[0-9a-f]{64}$/m);
    expect(content).toMatch(/^PARTNER_SECRET_ACTIVE_KEY_ID=k1$/m);
    expect(fillGeneratedSecrets(path, TEMPLATE, false)).toEqual([]);
  });

  it('only what the template declares, only the names asked for, nothing written on a dry run', () => {
    const withoutKeyring = envFile('');
    expect(fillGeneratedSecrets(withoutKeyring, 'JWT_SECRET=', false)).toEqual(['JWT_SECRET']);
    expect(readFileSync(withoutKeyring, 'utf-8')).not.toContain('PARTNER');

    const limited = envFile('JWT_SECRET=\n');
    expect(
      fillGeneratedSecrets(limited, TEMPLATE, false, ['PARTNER_SECRET_ACTIVE_KEY_ID']),
    ).toEqual(['PARTNER_SECRET_ACTIVE_KEY_ID']);
    expect(readFileSync(limited, 'utf-8')).toBe('JWT_SECRET=\nPARTNER_SECRET_ACTIVE_KEY_ID=k1\n');

    const missing = envFile();
    expect(fillGeneratedSecrets(missing, TEMPLATE, true)).toHaveLength(3);
    expect(existsSync(missing)).toBe(false);
  });
});
