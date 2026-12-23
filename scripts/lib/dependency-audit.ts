/**
 * Which known vulnerabilities stop CI (D87): high and critical ones in the dependencies that ship
 * (`--prod`). Developer tools are left out — they never reach the image, and a gate that is often
 * red for them is ignored.
 *
 * Bun 1.3.0 ignores `--audit-level` and `--ignore` together with `--json`, so both are applied here.
 */

export interface AuditException {
  /** The advisory, `GHSA-…`: a new one for the same package is not covered. */
  id: string;
  reason: string;
  /** `YYYY-MM-DD`; after this day the gate fails until someone looks at it again. */
  reviewBy: string;
}

/** Accepted for now, each with a reason. Remove an entry as soon as the update is in. */
export const AUDIT_EXCEPTIONS: readonly AuditException[] = [
  {
    id: 'GHSA-mrhx-c7xc-m3w5',
    reason:
      'zod < 4.6.6 collects an issue per invalid array element; fixed only in Zod 4, a migration of its own (D90). HTTP_BODY_LIMIT_BYTES bounds one request (measured: 1 MiB costs about 220 MB and 0.5 s), and no public route takes an array',
    reviewBy: '2027-01-31',
  },
];

const BLOCKING: ReadonlySet<string> = new Set(['high', 'critical']);

interface Advisory {
  package: string;
  id: string;
  severity: string;
  title: string;
  url: string;
}

/** The advisories in the output of `bun audit --json`; undefined when it is not an answer. */
const advisoriesOf = (output: string): Advisory[] | undefined => {
  try {
    const report = JSON.parse(output) as Record<string, Omit<Advisory, 'package' | 'id'>[]>;
    return Object.entries(report).flatMap(([name, advisories]) =>
      advisories.map(({ severity, title, url }) => ({
        package: name,
        id: url.slice(url.lastIndexOf('/') + 1),
        severity,
        title,
        url,
      })),
    );
  } catch {
    return undefined;
  }
};

/** What `bun run deps:audit` prints and its exit code. `today` is `YYYY-MM-DD`. */
export const auditReport = (
  output: string,
  today: string,
  exceptions: readonly AuditException[] = AUDIT_EXCEPTIONS,
): { exitCode: 0 | 1; text: string } => {
  const advisories = advisoriesOf(output);
  if (advisories === undefined) {
    return {
      exitCode: 1,
      text: `[deps:audit] No answer from bun audit (it needs the network), so nothing is known:\n${output.trim()}`,
    };
  }

  const blocking = advisories.filter(({ severity }) => BLOCKING.has(severity));
  const open = blocking.filter(({ id }) => !exceptions.some((exception) => exception.id === id));
  const overdue = exceptions.filter(({ reviewBy }) => reviewBy < today);
  const unused = exceptions.filter(({ id }) => !blocking.some((advisory) => advisory.id === id));

  const lines = [
    ...open.map(
      (advisory) =>
        `FAIL  ${advisory.package}: ${advisory.title} (${advisory.severity}) ${advisory.url}`,
    ),
    ...overdue.map(({ id, reviewBy }) => `FAIL  exception ${id} was due for review on ${reviewBy}`),
    ...exceptions
      .filter((exception) => !overdue.includes(exception) && !unused.includes(exception))
      .map(({ id, reason, reviewBy }) => `accepted until ${reviewBy}: ${id} — ${reason}`),
    ...unused.map(({ id }) => `note: exception ${id} matches nothing any more, remove it`),
  ];
  const failed = open.length > 0 || overdue.length > 0;
  const summary = failed
    ? 'Update the package (bun update <name>; bun pm why <name> shows who brings it in). Without a fix, or when it does not affect this application: an entry in AUDIT_EXCEPTIONS (scripts/lib/dependency-audit.ts) with the reason and a review date.'
    : 'No other high or critical vulnerability in the production dependencies.';
  return {
    exitCode: failed ? 1 : 0,
    text: [...lines, summary].map((line) => `[deps:audit] ${line}`).join('\n'),
  };
};
