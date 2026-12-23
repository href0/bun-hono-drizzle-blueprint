/**
 * `bun run deps:audit` — fails on a known high or critical vulnerability in a production dependency
 * that is not a written exception (D87, R94). Asks the npm registry, so it runs in CI and by hand,
 * not in `validate`: scripts/lib/dependency-audit.ts.
 */
import { spawnSync } from 'node:child_process';
import { readCli } from './lib/cli-args';
import { usageOf } from './lib/commands';
import { auditReport } from './lib/dependency-audit';

readCli(process.argv.slice(2), usageOf('deps-audit.ts'), {});

// The exit code says nothing: 1 for a vulnerability of any level and for a failed request alike.
const audit = spawnSync('bun', ['audit', '--prod', '--json'], { encoding: 'utf-8' });
// Without an answer stdout is empty and stderr has the reason.
const { exitCode, text } = auditReport(
  audit.stdout.trim() || audit.stderr,
  new Date().toISOString().slice(0, 10),
);
(exitCode === 0 ? console.log : console.error)(text);
process.exitCode = exitCode;
