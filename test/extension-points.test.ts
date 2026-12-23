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
