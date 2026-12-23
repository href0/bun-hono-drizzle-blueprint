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
    expect(report.documented).toEqual({ status: 409, code: 'ERR_PARCEL_SEALED' });
  });

  it('are held to the contract like the platform codes', () => {
    // Not in describeEndpoint({ errors }), or thrown by a class of another status: a 500 in tests.
    expect(report.undocumented).toEqual({ status: 500, code: 'ERR_INTERNAL' });
    expect(report.wrongClass).toEqual({ status: 500, code: 'ERR_INTERNAL' });
  });

  it('appear in the OpenAPI document and in the contract documents', () => {
    expect(report.routeCodes).toEqual(['ERR_PARCEL_SEALED']);
    expect(report.envelopeCodes).toEqual(['ERR_INTERNAL', 'ERR_PARCEL_SEALED']);
    expect(report.readme).toBe(true);
    expect(report.moduleDocument).toBe(true);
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

  it('are loaded before the platform by the application itself', () => {
    // The check that stops the start must be the project's: were src/core evaluated first,
    // platform.ts would stop it, without the groups of the project.
    const output = importFile('src/index.ts', { PORT: '0' });
    expect(reported(output)).toEqual(['PORT']);
    expect(output).toContain('src/config/index.ts');
    expect(output).not.toContain('src/config/platform.ts');
  });
});
