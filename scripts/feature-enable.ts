/**
 * `bun run feature:enable <feature> [--dry-run]` — brings back a feature that `bun run setup`
 * removed from this project (D78–D82). The work is in scripts/lib/feature-enable.ts; this file
 * reads the command line, so `--help` touches nothing.
 */
import { exitWithUsage, readCli } from './lib/cli-args';
import { usageOf } from './lib/commands';
import { featureByName, runFeatureEnable } from './lib/feature-enable';

const usage = usageOf('feature-enable.ts');
const cli = readCli(process.argv.slice(2), usage, { flags: ['--dry-run'], positionals: 1 });
if (cli.positionals.length === 0) exitWithUsage('name the feature to enable', usage);
const name = cli.positionals[0];
const feature = featureByName(name) ?? exitWithUsage(`unknown feature "${name}"`, usage);
process.exitCode = runFeatureEnable(process.cwd(), feature, cli.flags.has('--dry-run'));
