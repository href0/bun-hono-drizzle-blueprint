import { describe, expect, it } from 'bun:test';
import { AUDIT_EXCEPTIONS, auditReport, type AuditException } from './dependency-audit';

const TODAY = '2026-12-23';

const advisory = (id: string, severity: string) => ({
  id: 1,
  url: `https://github.com/advisories/${id}`,
  title: `Problem ${id}`,
  severity,
  vulnerable_versions: '<2.0.0',
});
/** The shape of `bun audit --json`. */
const output = (report: Record<string, ReturnType<typeof advisory>[]>): string =>
  JSON.stringify(report);

const exception = (id: string, reviewBy = '2027-01-31'): AuditException => ({
  id,
  reason: 'no fix yet',
  reviewBy,
});

describe('auditReport (D87)', () => {
  it('passes without vulnerabilities, or with low and moderate ones only', () => {
    expect(auditReport('{}\n', TODAY, []).exitCode).toBe(0);
    const minor = output({ sample: [advisory('GHSA-1', 'low'), advisory('GHSA-2', 'moderate')] });
    expect(auditReport(minor, TODAY, []).exitCode).toBe(0);
  });

  it.each(['high', 'critical'])(
    'fails on a %s one and names package, advisory and fix',
    (level) => {
      const { exitCode, text } = auditReport(
        output({ sample: [advisory('GHSA-1', level)] }),
        TODAY,
        [],
      );
      expect(exitCode).toBe(1);
      expect(text).toContain(`sample: Problem GHSA-1 (${level})`);
      expect(text).toContain('https://github.com/advisories/GHSA-1');
      expect(text).toContain('AUDIT_EXCEPTIONS');
    },
  );

  it('accepts a written exception, for that advisory only', () => {
    const one = output({ sample: [advisory('GHSA-1', 'high')] });
    const accepted = auditReport(one, TODAY, [exception('GHSA-1')]);
    expect(accepted.exitCode).toBe(0);
    expect(accepted.text).toContain('accepted until 2027-01-31: GHSA-1 — no fix yet');

    const two = output({ sample: [advisory('GHSA-1', 'high'), advisory('GHSA-2', 'high')] });
    const refused = auditReport(two, TODAY, [exception('GHSA-1')]);
    expect(refused.exitCode).toBe(1);
    expect(refused.text).toContain('Problem GHSA-2');
    expect(refused.text).not.toContain('Problem GHSA-1');
  });

  it('fails once the review date of an exception has passed, not on the day itself', () => {
    const one = output({ sample: [advisory('GHSA-1', 'high')] });
    expect(auditReport(one, TODAY, [exception('GHSA-1', TODAY)]).exitCode).toBe(0);
    const overdue = auditReport(one, TODAY, [exception('GHSA-1', '2026-12-22')]);
    expect(overdue.exitCode).toBe(1);
    expect(overdue.text).toContain('exception GHSA-1 was due for review on 2026-12-22');
  });

  it('notes an exception that matches nothing any more', () => {
    const { exitCode, text } = auditReport('{}', TODAY, [exception('GHSA-1')]);
    expect(exitCode).toBe(0);
    expect(text).toContain('exception GHSA-1 matches nothing any more, remove it');
  });

  it('fails when bun audit gave no answer (offline, registry down, no lockfile)', () => {
    for (const answer of ['', 'ConnectionRefused: audit request failed']) {
      const { exitCode, text } = auditReport(answer, TODAY, []);
      expect(exitCode).toBe(1);
      expect(text).toContain('No answer from bun audit');
    }
  });

  it('every exception of this project has an advisory ID, a reason and a date', () => {
    for (const { id, reason, reviewBy } of AUDIT_EXCEPTIONS) {
      expect(id).toMatch(/^GHSA(-[0-9a-z]{4}){3}$/);
      expect(reason.length).toBeGreaterThan(20);
      expect(reviewBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
