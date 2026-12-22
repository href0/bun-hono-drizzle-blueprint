/**
 * `bun run db:check` — fails when a schema file has a change that no migration in `drizzle/`
 * contains (D89, R92). Offline, writes nothing: scripts/lib/schema-drift.ts.
 */
import { readCli } from './lib/cli-args';
import { usageOf } from './lib/commands';
import { driftReport, schemaDrift } from './lib/schema-drift';

readCli(process.argv.slice(2), usageOf('db-check.ts'), {});

const { exitCode, text } = driftReport(schemaDrift(process.cwd()));
(exitCode === 0 ? console.log : console.error)(text);
process.exitCode = exitCode;
