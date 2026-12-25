import { beforeAll, describe, expect, it } from 'bun:test';
import { HERMETIC_ENV } from './setup/hermetic-env';
import type { SampleReport } from './helpers/sample-project';

/**
 * A project adds its own parts without editing `src/core` (D97): `test/helpers/sample-project.ts`
 * does, in a process of its own, and reports what the platform made of them.
 */
let report: SampleReport;

beforeAll(() => {
  const run = Bun.spawnSync(['bun', 'test/helpers/sample-project.ts'], {
    env: { ...process.env, ...HERMETIC_ENV },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const lines = run.stdout.toString().trim().split('\n');
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  report = JSON.parse(lines.at(-1) ?? '') as SampleReport;
});

describe('error codes a project defines (D101)', () => {
  it('are sent with the status of their class', () => {
    expect(report.documented).toMatchObject({ status: 409, code: 'ERR_PARCEL_SEALED' });
  });

  it('are held to the contract like the platform codes', () => {
    // Not in describeEndpoint({ errors }), or thrown by a class of another status: a 500 in tests.
    expect(report.undocumented).toMatchObject({ status: 500, code: 'ERR_INTERNAL' });
    expect(report.wrongClass).toMatchObject({ status: 500, code: 'ERR_INTERNAL' });
  });

  it('appear in the OpenAPI document and in the contract documents', () => {
    expect(report.routeCodes).toEqual(['ERR_PARCEL_SEALED']);
    expect(report.definedCodes).toEqual(['ERR_PARCEL_SEALED', 'ERR_SCANNER_UNKNOWN']);
    expect(report.readme).toBe(true);
    expect(report.moduleDocument).toBe(true);
  });
});

describe('an inbound channel a project adds (D103)', () => {
  it('lets its verified callers in, as an actor of their own, and refuses the others', () => {
    expect(report.channel.verified).toMatchObject({ status: 200, actor: 'scanner:s1' });
    expect(report.channel.refused).toMatchObject({ status: 401, code: 'ERR_SCANNER_UNKNOWN' });
  });

  it('opens no other route to them', () => {
    expect(report.channel.elsewhere).toMatchObject({ status: 401, code: 'ERR_UNAUTHORIZED' });
  });

  it('is documented with its own headers and codes', () => {
    expect(report.channel.security).toEqual([{ scannerId: [] }]);
    expect(report.channel.codes).toEqual(['ERR_SCANNER_UNKNOWN']);
  });

  it('is outside the global limit: only its refused callers are counted (D29)', () => {
    expect(report.channel.verified.limits).toEqual([]);
    expect(report.channel.refused.limits).toEqual(['inbound-rejected']);
    expect(report.channel.elsewhere.limits).toEqual(['global']);
  });
});

describe('a webhook vendor a project adds (D23, D106)', () => {
  it('reaches its receiver only with a signature its verifier accepts', () => {
    expect(report.webhook.verified).toMatchObject({ status: 200, actor: 'webhook:courier' });
    expect(report.webhook.refused).toMatchObject({
      status: 401,
      code: 'ERR_WEBHOOK_SIGNATURE_INVALID',
      limits: ['inbound-rejected'],
    });
    expect(report.webhook.security).toEqual([{ 'courier-webhook': [] }]);
  });

  it('leaves the receiver of a vendor that is not listed closed', () => {
    expect(report.webhook.unlisted).toMatchObject({
      status: 401,
      code: 'ERR_WEBHOOK_SIGNATURE_INVALID',
    });
  });
});

describe('a public route a project adds (D105)', () => {
  it('needs no access token, for its own method only', () => {
    expect(report.publicRoute.open).toMatchObject({ status: 200, actor: 'anonymous' });
    expect(report.publicRoute.otherMethod).toMatchObject({ status: 401, code: 'ERR_UNAUTHORIZED' });
  });

  it('is documented without authentication', () => {
    expect(report.publicRoute.security).toBeNull();
    expect(report.publicRoute.otherSecurity).toEqual([{ bearerAuth: [] }]);
  });
});

describe('tables a project adds (D105)', () => {
  it('are held to the conventions of the platform, with exceptions of their own', () => {
    expect(report.tables.valid).toEqual([]);
    expect(report.tables.broken).toEqual([
      'unindexed_parcels.owner_id: foreign key without an index starting with it',
    ]);
    expect(report.tables.unlisted).toEqual([
      'parcel_scans: sequential id but not listed in APPEND_ONLY_TABLES',
    ]);
  });
});

describe('a cache prefix a project adds (D103)', () => {
  it('is its own', () => {
    expect(report.cachePrefix).toBe('parcel:');
  });
});

describe('configuration groups a project adds (D102)', () => {
  const importFile = (file: string, env: Record<string, string>): string => {
    const run = Bun.spawnSync(['bun', '-e', `await import('./${file}')`], {
      env: { ...process.env, ...HERMETIC_ENV, ...env },
      stdout: 'ignore',
      stderr: 'pipe',
    });
    return run.exitCode === 0 ? '' : run.stderr.toString();
  };
  const reported = (output: string): string[] =>
    [...output.matchAll(/^ {2}- ([^:]+):/gm)].map((match) => match.at(1) ?? '');

  it('are typed and built like the ones of the platform', () => {
    expect(report.parcelLimit).toBe(10);
  });

  it('fail in one report with the groups of the platform', () => {
    const output = importFile('test/helpers/sample-config.ts', { PORT: '0', PARCEL_LIMIT: '-1' });
    expect(reported(output)).toEqual(['PORT', 'PARCEL_LIMIT']);
    expect(importFile('test/helpers/sample-config.ts', {})).toBe('');
  });

  // The scripts that load modules of the project next to the platform: the server and db:migrate.
  it.each(['src/index.ts', 'scripts/migrate.ts', 'scripts/sync-permissions.ts'])(
    'are loaded first by %s',
    (file) => {
      // The check that stops the start must be the project's: were src/core evaluated first,
      // platform.ts would stop it, without the groups of the project.
      const output = importFile(file, { PORT: '0' });
      expect(reported(output)).toEqual(['PORT']);
      expect(output).toContain('src/config/index.ts');
      expect(output).not.toContain('src/config/platform.ts');
    },
  );
});
