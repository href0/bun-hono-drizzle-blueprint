import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAppConfig } from './app.config';
import { buildAuthConfig } from './auth.config';
import { buildDatabaseConfig } from './database.config';
import { buildHttpConfig } from './http.config';
import { createConfigLoader } from './load-config';
import type { EnvSource } from './parse-env';
import { buildRedisConfig } from './redis.config';

/** Variable names in the report, in order. */
const reported = (report: string): string[] =>
  [...report.matchAll(/^ {2}- ([^:]+):/gm)].map((match) => match.at(1) ?? '');

/** The report of the core groups loaded from `source`, wired like the real ones; '' when valid. */
const reportOf = (source: EnvSource): string => {
  const loader = createConfigLoader(source);
  const app = loader.load(buildAppConfig);
  loader.load((env) => buildAuthConfig(env, app));
  loader.load(buildDatabaseConfig);
  loader.load((env) => buildHttpConfig(env, app));
  loader.load((env) => buildRedisConfig(env, app));
  try {
    loader.assertValid();
    return '';
  } catch (err: unknown) {
    return err instanceof Error ? err.message : String(err);
  }
};

const VALID: EnvSource = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://user:pass@db:5432/app',
  JWT_SECRET: 'x'.repeat(32),
  REDIS_HOST: 'redis',
};

describe('createConfigLoader (Unit)', () => {
  it('returns the built config and passes when every group is valid', () => {
    const loader = createConfigLoader(VALID);
    expect(loader.load(buildAppConfig).NODE_ENV).toBe('production');
    expect(loader.assertValid).not.toThrow();
    expect(reportOf(VALID)).toBe('');
  });

  it('reports the invalid variables of every group at once, without values', () => {
    const report = reportOf({
      ...VALID,
      DATABASE_URL: 'secret-not-a-url',
      JWT_SECRET: 'secret-short',
      REDIS_HOST: undefined,
    });
    expect(reported(report)).toEqual(['JWT_SECRET', 'DATABASE_URL', 'REDIS_HOST']);
    for (const group of ['auth', 'database', 'redis']) expect(report).toContain(`(${group}):`);
    expect(report).not.toContain('secret-');
  });

  it('adds no error to the groups that read an invalid app group', () => {
    expect(reported(reportOf({ ...VALID, PORT: '0', NODE_ENV: 'prod' }))).toEqual([
      'NODE_ENV',
      'PORT',
    ]);
  });

  it('still applies the valid app variables to the groups that read them', () => {
    // "*" is refused in production only: NODE_ENV must survive the invalid PORT.
    expect(reported(reportOf({ ...VALID, PORT: '0', CORS_ORIGINS: '*' }))).toEqual([
      'PORT',
      'CORS_ORIGINS',
    ]);
  });

  it('collects a failed check before the groups', () => {
    const loader = createConfigLoader({ PORT: '0' });
    loader.check(() => {
      throw new Error('stale name\n');
    });
    loader.check(() => undefined);
    loader.load(buildAppConfig);
    expect(loader.assertValid).toThrow(/^stale name\nInvalid environment configuration \(app\):/);
  });

  it('lets an error that is not about the environment through', () => {
    expect(() =>
      createConfigLoader({}).load(() => {
        throw new TypeError('a bug');
      }),
    ).toThrow('a bug');
  });
});

describe('src/config (D88)', () => {
  // An empty folder: Bun must not load an env file of this one.
  let folder = '';
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'config-'));
  });
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  const importFrom = (file: string, env: Record<string, string>) => {
    const child = Bun.spawnSync(
      [process.execPath, '-e', `await import(${JSON.stringify(join(import.meta.dir, file))})`],
      { cwd: folder, env, stdout: 'ignore', stderr: 'pipe', timeout: 20_000 },
    );
    return { exitCode: child.exitCode, stderr: child.stderr.toString() };
  };
  const importBarrel = (env: Record<string, string>) => importFrom('index.ts', env);

  it('stops the import of the barrel with one report: renamed names and every group', () => {
    const { exitCode, stderr } = importBarrel({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://secret-origin.example',
      PORT: '0',
      JWT_SECRET: 'secret-short',
    });
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain('DATABASE_URL is not set');
    for (const name of ['CORS_ORIGIN', 'PORT', 'JWT_SECRET', 'DATABASE_URL', 'REDIS_HOST']) {
      expect(reported(stderr)).toContain(name);
    }
    expect(stderr).not.toContain('secret-');
  });

  it('imports with a valid environment', () => {
    expect(importBarrel({ NODE_ENV: 'test' })).toEqual({ exitCode: 0, stderr: '' });
  });

  it('refuses an invalid platform group for whoever imports only the platform', () => {
    const { exitCode, stderr } = importFrom('platform.ts', { NODE_ENV: 'test', PORT: '0' });
    expect(exitCode).not.toBe(0);
    expect(reported(stderr)).toEqual(['PORT']);
    expect(importFrom('platform.ts', { NODE_ENV: 'test' })).toEqual({ exitCode: 0, stderr: '' });
  });

  // partner:start
  it('asks for the partner keys only where the partner gateway is imported (D103)', () => {
    const env = {
      ...Object.fromEntries(
        Object.entries(VALID).filter((entry): entry is [string, string] => entry[1] !== undefined),
      ),
      PORT: '0',
    };
    expect(reported(importFrom('platform.ts', env).stderr)).toEqual(['PORT']);
    expect(reported(importFrom('partner.ts', env).stderr)).toEqual([
      'PARTNER_SECRET_KEYS',
      'PARTNER_SECRET_ACTIVE_KEY_ID',
    ]);
    // The barrel of a project that uses it: one report.
    expect(reported(importBarrel(env).stderr)).toEqual(
      expect.arrayContaining(['PORT', 'PARTNER_SECRET_KEYS', 'PARTNER_SECRET_ACTIVE_KEY_ID']),
    );
  });
  // partner:end

  const read = (file: string): string => readFileSync(join(import.meta.dir, file), 'utf8');
  const groups = readdirSync(import.meta.dir).filter((file) => file.endsWith('.config.ts'));

  it.each(groups)('%s is loaded through configLoader and exported from the barrel', (file) => {
    expect(read(file)).toContain('= configLoader.load(');
    expect(read(file)).not.toContain('envSource');
    const line = `export * from './${file.replace(/\.ts$/, '')}';`;
    expect(read('index.ts') + read('platform-groups.ts')).toContain(line);
  });
});
