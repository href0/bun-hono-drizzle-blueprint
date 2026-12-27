/**
 * The plan of `bun run feature:enable <feature>` (D78–D82): what it takes to bring a feature that
 * `bun run setup` pruned back into a project, computed from the boilerplate at the release the
 * project started from (`package.json` → `boilerplate`). Nothing is written here: the command
 * writes `edits` and `copies` only when `problems` is empty (D81).
 *
 * The base is not guessed. Setup does more than prune the feature (it removes the examples whose
 * lines sit next to the feature's regions, renames the identity, reflows imports with Prettier), so
 * the boilerplate at the pin is exported twice and `setup` is replayed on it with the flags the
 * project used (`boilerplate.setup`): without the feature = the base, with it = theirs. Then:
 *
 * - a file only the replay with the feature has is copied (never over a project file that differs);
 * - a file both have, with different content, is merged three ways (ours = the project's file), so
 *   the project's own changes around a region survive; a conflict is a problem naming the lines,
 *   except where both sides only added lines above a permanent `// scaffold:` marker (both stay);
 * - documentation the project rewrote or deleted never blocks the code: it is left as it is and
 *   listed (`manual`) for the developer to update;
 * - `package.json` gets the scripts and packages the feature adds (a package the project already has
 *   keeps its version) and `boilerplate.features.<name> = true`;
 * - generated and project-owned files (`drizzle/`, `docs/api/`, `CHANGELOG.md`, `bun.lock`) are
 *   left to `db:generate`, `openapi:update` and `bun install`.
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fillGeneratedSecrets } from './env-secrets';
import { type Feature, FEATURES, recordedFeatures } from './feature-prune';
import { titleOf } from './scaffold';

/** The boilerplate at one release, able to write itself into a folder. */
export interface UpstreamSource {
  export(dir: string): void;
}

export type MergeFile = (
  ours: string,
  base: string,
  theirs: string,
) => { content: string; conflicts: number };

export class UpstreamError extends Error {}

/** What a replay of setup needs, from `package.json` → `boilerplate.setup`. */
export interface SetupRecord {
  name: string;
  title: string;
  keepExamples: boolean;
}

export interface EnablePlan {
  /** Project files that change (merged shared files, `package.json`), by relative path. */
  edits: Map<string, string>;
  /** Files only the feature needs that the project does not have yet. */
  copies: Map<string, Buffer>;
  /** Files the feature adds or changes (copied, merged or taken whole). */
  merged: number;
  /** Documentation left as the project has it, although the feature changes it: updated by hand. */
  manual: string[];
  /** Packages the feature adds to `package.json`: `bun install` is then a next step. */
  packages: string[];
  /** Packages the project already has in another version than the feature: the project's stays. */
  keptPackages: string[];
  /** Everything that stops the command before it writes (then `edits` and `copies` are empty). */
  problems: string[];
}

const run = (cwd: string, command: string, args: readonly string[], input?: Buffer) => {
  const result = spawnSync(command, [...args], { cwd, input, maxBuffer: 512 * 1024 * 1024 });
  return { ok: result.status === 0, out: result.stdout, err: result.stderr };
};

/**
 * The commit (or, for a copy that recorded none, the release tag) the project started from, D79.
 * Throws UpstreamError with what to do when this repository does not have it.
 */
export const resolveUpstreamRef = (rootDir: string): string => {
  const { boilerplate } = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf-8')) as {
    boilerplate?: { version?: string; commit?: string };
  };
  if (boilerplate === undefined) {
    throw new UpstreamError(
      'package.json has no "boilerplate": this is not a project set up from the boilerplate',
    );
  }
  const candidates = [boilerplate.commit, boilerplate.version && `v${boilerplate.version}`].filter(
    (ref): ref is string => typeof ref === 'string' && ref !== '',
  );
  for (const ref of candidates) {
    if (run(rootDir, 'git', ['cat-file', '-e', `${ref}^{commit}`]).ok) return ref;
  }
  throw new UpstreamError(
    `the boilerplate release this project started from (${candidates.join(' / ') || 'not recorded'}) is not in this repository: run "git fetch upstream --tags" (docs/standards/git-workflow.md §1.2); a copy set up without git history has no source to restore from`,
  );
};

/** The boilerplate at `ref`, exported with `git archive`. */
export const gitUpstream = (rootDir: string, ref: string): UpstreamSource => ({
  export: (dir) => {
    const archive = run(rootDir, 'git', ['archive', '--format=tar', ref]);
    if (!archive.ok) {
      throw new UpstreamError(`git archive ${ref} failed: ${archive.err.toString()}`);
    }
    mkdirSync(dir, { recursive: true });
    const unpacked = run(dir, 'tar', ['-x', '-f', '-'], archive.out);
    if (!unpacked.ok) throw new UpstreamError(`tar failed: ${unpacked.err.toString()}`);
  },
});

/**
 * A conflict (diff3 style) with an empty base, directly above a `// scaffold:` marker: a list
 * `bun run scaffold` and the feature both add lines to. Their order there means nothing.
 */
const SCAFFOLD_CONFLICT =
  /^<<<<<<< project\n((?:(?!<<<<<<<|\|{7}).*\n)*)\|{7} without\n=======\n((?:(?!>>>>>>>).*\n)*)>>>>>>> with\n(?=[ \t]*\/\/ scaffold:)/gm;

/**
 * `git merge-file`: the exit code is the number of conflicts (capped), above 127 an error. When
 * every conflict is one `scaffold` explains, both additions are kept: the feature's lines first,
 * where a project that kept it has them, then the project's.
 */
export const gitMergeFile: MergeFile = (ours, base, theirs) => {
  const dir = mkdtempSync(join(tmpdir(), 'feature-merge-'));
  try {
    writeFileSync(join(dir, 'ours'), ours);
    writeFileSync(join(dir, 'base'), base);
    writeFileSync(join(dir, 'theirs'), theirs);
    const labels = ['project', 'without', 'with'].flatMap((label) => ['-L', label]);
    const mergeWith = (...options: string[]): { content: string; conflicts: number } => {
      const args = ['merge-file', '-p', ...options, ...labels, 'ours', 'base', 'theirs'];
      const merged = spawnSync('git', args, { cwd: dir, maxBuffer: 256 * 1024 * 1024 });
      if (merged.status === null || merged.status > 127) {
        throw new UpstreamError(`git merge-file failed: ${merged.stderr.toString('utf-8').trim()}`);
      }
      return { content: merged.stdout.toString('utf-8'), conflicts: merged.status };
    };
    const merged = mergeWith();
    if (merged.conflicts === 0) return merged;
    // Again with the base shown, which tells an addition on both sides from a changed line.
    const shown = mergeWith('--diff3');
    let explained = 0;
    const content = shown.content.replace(
      SCAFFOLD_CONFLICT,
      (_conflict, added: string, featured: string) => {
        explained += 1;
        return featured + added;
      },
    );
    return explained === shown.conflicts ? { content, conflicts: 0 } : merged;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/**
 * The answers setup was given. A project from before D84 recorded none: its package name, the
 * title derived from it and whether the example `orders` module is still there stand in.
 */
export const setupRecordOf = (rootDir: string): SetupRecord => {
  const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf-8')) as {
    name?: string;
    boilerplate?: { setup?: Partial<SetupRecord> };
  };
  const recorded = pkg.boilerplate?.setup;
  const name = recorded?.name ?? pkg.name ?? '';
  return {
    name,
    title: recorded?.title ?? titleOf(name),
    keepExamples: recorded?.keepExamples ?? existsSync(resolve(rootDir, 'src/modules/orders')),
  };
};

const registry = Object.values(FEATURES) as readonly Feature[];

/** Built, not written whole: knip would read a spawn argument that looks like a path as an import. */
const SETUP_SCRIPT = join('scripts', 'setup.ts');

/**
 * The arguments of the setup replay: the project's name, title and examples, `--no-<feature>` for
 * every feature the project pruned, and for `target` only when the replay is the one without it.
 */
export const replayArgs = (
  record: SetupRecord,
  recorded: Readonly<Record<string, boolean>>,
  target: Feature,
  withTarget: boolean,
  known: readonly Feature[] = registry,
): string[] => [
  record.name,
  `--title=${record.title}`,
  ...(record.keepExamples ? ['--keep-examples'] : []),
  ...known
    .filter((one) =>
      one.name === target.name ? !withTarget : one.name in recorded && !recorded[one.name],
    )
    .map((one) => `--no-${one.name}`),
];

/**
 * Exports the boilerplate into `dir` and runs its own `setup` there with `args` (the project's
 * `node_modules` is linked, nothing is installed). Throws UpstreamError when setup fails.
 */
export const replaySetup = (
  upstream: UpstreamSource,
  dir: string,
  args: readonly string[],
  modulesFrom: string,
): void => {
  upstream.export(dir);
  if (existsSync(modulesFrom) && !existsSync(join(dir, 'node_modules'))) {
    symlinkSync(modulesFrom, join(dir, 'node_modules'), 'dir');
  }
  const setup = spawnSync('bun', [SETUP_SCRIPT, ...args], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (setup.status !== 0) {
    const tail = `${setup.stdout}${setup.stderr}`.trim().split('\n').slice(-15).join('\n');
    throw new UpstreamError(
      `setup replayed on the boilerplate release failed (bun ${SETUP_SCRIPT} ${args.join(' ')}):\n${tail}`,
    );
  }
};

export interface Replays {
  /** Setup's result without the feature (the base) and with it (theirs). */
  without: string;
  with: string;
  cleanup: () => void;
}

/** The two replays `planFeatureEnable` compares, in folders removed by `cleanup`. */
export const replayBoth = (
  rootDir: string,
  feature: Feature,
  upstream: UpstreamSource,
  known: readonly Feature[] = registry,
): Replays => {
  const root = mkdtempSync(join(tmpdir(), 'feature-replay-'));
  const cleanup = (): void => {
    rmSync(root, { recursive: true, force: true });
  };
  try {
    const record = setupRecordOf(rootDir);
    const recorded =
      recordedFeatures(readFileSync(resolve(rootDir, 'package.json'), 'utf-8')) ?? {};
    const modules = resolve(rootDir, 'node_modules');
    const without = join(root, 'without');
    const withFeature = join(root, 'with');
    replaySetup(upstream, without, replayArgs(record, recorded, feature, false, known), modules);
    replaySetup(upstream, withFeature, replayArgs(record, recorded, feature, true, known), modules);
    return { without, with: withFeature, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
};

/** Left to `db:generate` / `openapi:update` or owned by the project: never merged or copied. */
const SKIPPED = [
  'node_modules',
  '.git',
  'dist',
  'coverage',
  'drizzle',
  'docs/api',
  'CHANGELOG.md',
  'bun.lock',
  'package.json',
];

/** Files feature:enable leaves alone: generated ones, and those the project or developer owns. */
export const isSkipped = (file: string): boolean => {
  const name = file.split('/').at(-1) ?? '';
  // The local env files hold secrets; only the template is ever merged.
  if (name.startsWith('.env') && name !== '.env.example') return true;
  return SKIPPED.some((path) => file === path || file.startsWith(`${path}/`));
};

const listing = (root: string, dir = root): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    const file = relative(root, path).replaceAll('\\', '/');
    if (isSkipped(file)) return [];
    return entry.isDirectory() ? listing(root, path) : [file];
  });

/** Read by people, not by the application: a rewritten README must not hold back the code. */
const isDocumentation = (file: string): boolean =>
  file.endsWith('.md') || file.startsWith('docs-site/');

type PackageEntries = Partial<
  Record<'scripts' | 'dependencies' | 'devDependencies', Record<string, string>>
>;

/** The entries of a `package.json` section that only the replay with the feature has. */
const addedEntries = (
  replays: Pick<Replays, 'without' | 'with'>,
  section: keyof PackageEntries,
): [name: string, value: string][] => {
  const entriesOf = (dir: string): Record<string, string> =>
    (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8')) as PackageEntries)[section] ?? {};
  const without = entriesOf(replays.without);
  return Object.entries(entriesOf(replays.with)).filter(([name, value]) => without[name] !== value);
};

/** What it takes to bring `feature` back, from the two setup replays (see the file header). */
export const planFeatureEnable = (
  rootDir: string,
  feature: Feature,
  replays: Pick<Replays, 'without' | 'with'>,
  merge: MergeFile = gitMergeFile,
): EnablePlan => {
  const plan: EnablePlan = {
    edits: new Map(),
    copies: new Map(),
    merged: 0,
    manual: [],
    packages: [],
    keptPackages: [],
    problems: [],
  };
  /** Stops the command, or for documentation only lists the file. */
  const stop = (file: string, reason: string): void => {
    (isDocumentation(file) ? plan.manual : plan.problems).push(`${file}: ${reason}`);
  };
  const blocked = (): EnablePlan => ({
    edits: new Map(),
    copies: new Map(),
    merged: plan.merged,
    manual: plan.manual,
    packages: [],
    keptPackages: [],
    problems: plan.problems,
  });

  const projectPackage = readFileSync(resolve(rootDir, 'package.json'), 'utf-8');
  const recorded = recordedFeatures(projectPackage);
  if (recorded === undefined) {
    plan.problems.push('package.json has no "boilerplate": run bun run setup first');
    return blocked();
  }
  if (recorded[feature.name]) {
    plan.problems.push(
      `the ${feature.label} is already enabled (package.json → boilerplate.features)`,
    );
    return blocked();
  }

  for (const file of listing(replays.with)) {
    const theirs = readFileSync(join(replays.with, file));
    const basePath = join(replays.without, file);
    const target = resolve(rootDir, file);
    if (!existsSync(basePath)) {
      // A file only the feature needs.
      plan.merged += 1;
      if (!existsSync(target)) plan.copies.set(file, theirs);
      else if (!readFileSync(target).equals(theirs)) {
        stop(file, 'exists in the project and differs from the boilerplate (not overwritten)');
      }
      continue;
    }
    const base = readFileSync(basePath);
    if (base.equals(theirs)) continue;
    plan.merged += 1;
    if (!existsSync(target)) {
      stop(file, `the project deleted this file but the ${feature.label} changes it`);
      continue;
    }
    const ours = readFileSync(target, 'utf-8');
    if (ours === theirs.toString('utf-8')) continue;
    if (ours === base.toString('utf-8')) {
      plan.edits.set(file, theirs.toString('utf-8'));
      continue;
    }
    const merged = merge(ours, base.toString('utf-8'), theirs.toString('utf-8'));
    if (merged.conflicts > 0) {
      const lines = merged.content
        .split('\n')
        .flatMap((line, index) => (line.startsWith('<<<<<<<') ? [index + 1] : []));
      stop(
        file,
        `${merged.conflicts} conflict(s) with the project's own changes (merged result line ${lines.join(', ')})`,
      );
    } else if (merged.content !== ours) plan.edits.set(file, merged.content);
  }

  // The scripts and packages the feature adds, and the record.
  const project = JSON.parse(projectPackage) as PackageEntries & {
    boilerplate: { features?: Record<string, boolean> } & Record<string, unknown>;
  };
  const scripts = { ...project.scripts };
  for (const [name, command] of addedEntries(replays, 'scripts')) {
    if (name in scripts && scripts[name] !== command) {
      plan.problems.push(
        `package.json script "${name}": the project has another command (not overwritten)`,
      );
    } else scripts[name] = command;
  }
  // The pre-D84 boolean of the same name goes: `features` is the record now.
  const boilerplate = Object.fromEntries(
    Object.entries(project.boilerplate).filter(([key]) => key !== feature.name),
  );
  project.scripts = scripts;
  const installed = { ...project.dependencies, ...project.devDependencies };
  for (const section of ['dependencies', 'devDependencies'] as const) {
    const added = addedEntries(replays, section).filter(([name, version]) => {
      if (!(name in installed)) return true;
      const own = installed[name];
      if (own !== version) plan.keptPackages.push(`${name} ${own} (the feature: ${version})`);
      return false;
    });
    if (added.length === 0) continue;
    plan.packages.push(...added.map(([name, version]) => `${name}@${version}`));
    // Sorted, as `bun add` writes them.
    project[section] = Object.fromEntries(
      [...Object.entries(project[section] ?? {}), ...added].sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  }
  project.boilerplate = { ...boilerplate, features: { ...recorded, [feature.name]: true } };
  plan.edits.set('package.json', `${JSON.stringify(project, null, 2)}\n`);

  return plan.problems.length > 0 ? blocked() : plan;
};

export const FEATURE_ENABLE_USAGE = `Usage: bun run feature:enable <feature> [--dry-run]
  Brings back a feature that bun run setup removed from this project (${registry.map((one) => one.name).join(', ')}).
  It replays setup at the boilerplate release the project started from (package.json →
  boilerplate; the remote upstream must have it: git fetch upstream --tags) without and with the
  feature, and merges the difference into your files. It stops before writing anything on a
  conflict with your own changes, a feature file you changed, or uncommitted changes.
  Documentation (*.md, docs-site/) you rewrote or deleted is left as it is and listed instead.
  --dry-run   print what it would change; write nothing
  Afterwards: bun run db:generate, bun run env dev db:migrate, bun run openapi:update,
  bun run validate:full (it lists them, with bun install when the feature adds packages).`;

/** The feature of the registry with this name. */
export const featureByName = (name: string): Feature | undefined =>
  registry.find((one) => one.name === name);

/** The local development env file: the secrets the feature needs go there (D82). */
const DEV_ENV_FILE = '.env.dev';

export interface EnableDeps {
  /** The two setup replays (default: from the remote `upstream` at the pinned release). */
  replays: (rootDir: string, feature: Feature) => Replays;
  log: (line: string) => void;
}

const replaysFromUpstream = (rootDir: string, feature: Feature): Replays =>
  replayBoth(rootDir, feature, gitUpstream(rootDir, resolveUpstreamRef(rootDir)));

/**
 * `bun run feature:enable`: checks, plans, and — unless `dryRun` or a problem stops it — writes the
 * plan, fills the feature's secrets in the local env file, runs its hook and prints what is left
 * to do. Returns the exit code.
 */
export const runFeatureEnable = (
  rootDir: string,
  feature: Feature,
  dryRun: boolean,
  deps: Partial<EnableDeps> = {},
): number => {
  const log =
    deps.log ??
    ((line: string): void => {
      console.log(line);
    });
  const say = (line: string): void => {
    log(`[feature:enable] ${line}`);
  };
  const fail = (problems: readonly string[]): number => {
    say(`Cannot enable the ${feature.label}:`);
    for (const problem of problems) log(`  - ${problem}`);
    say('Nothing was written.');
    return 1;
  };

  const recorded = recordedFeatures(readFileSync(resolve(rootDir, 'package.json'), 'utf-8'));
  if (recorded === undefined)
    return fail(['package.json has no "boilerplate": run bun run setup first']);
  if (recorded[feature.name]) {
    return fail([`it is already enabled (package.json → boilerplate.features)`]);
  }
  if (!dryRun) {
    const status = run(rootDir, 'git', ['status', '--porcelain']);
    if (!status.ok) return fail(['this is not a git repository']);
    if (status.out.length > 0) {
      return fail([
        'the working tree has uncommitted changes: commit or stash them first, so that git diff shows only what feature:enable wrote',
      ]);
    }
  }

  say(`Replaying setup at the boilerplate release, without and with the ${feature.label}…`);
  let replays: Replays;
  try {
    replays = (deps.replays ?? replaysFromUpstream)(rootDir, feature);
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error;
    return fail([error.message]);
  }
  let plan: EnablePlan;
  try {
    plan = planFeatureEnable(rootDir, feature, replays);
  } finally {
    replays.cleanup();
  }
  if (plan.problems.length > 0) return fail(plan.problems);

  say(
    `${dryRun ? 'Would add' : 'Add'} ${String(plan.copies.size)} file(s) only the ${feature.label} needs`,
  );
  say(
    `${dryRun ? 'Would update' : 'Update'} ${String(plan.edits.size)} file(s): ${[...plan.edits.keys()].join(', ')}`,
  );

  if (plan.manual.length > 0) {
    say(
      `${dryRun ? 'Would leave' : 'Left'} your documentation as it is; what it says about the ${feature.label} is yours to update (the original: git show <boilerplate.commit>:<file>):`,
    );
    for (const file of plan.manual) log(`  - ${file}`);
  }

  if (plan.packages.length > 0) {
    say(`${dryRun ? 'Would add' : 'Added'} to package.json: ${plan.packages.join(', ')}`);
  }
  if (plan.keptPackages.length > 0) {
    say(`Your version stays, check that it fits: ${plan.keptPackages.join(', ')}`);
  }

  if (!dryRun) {
    for (const [file, content] of plan.edits)
      writeFileSync(resolve(rootDir, file), content, 'utf-8');
    for (const [file, data] of plan.copies) {
      mkdirSync(dirname(resolve(rootDir, file)), { recursive: true });
      writeFileSync(resolve(rootDir, file), data);
    }
  }

  const envPath = resolve(rootDir, DEV_ENV_FILE);
  if (existsSync(envPath)) {
    const template =
      plan.edits.get('.env.example') ?? readFileSync(resolve(rootDir, '.env.example'), 'utf-8');
    const generated = fillGeneratedSecrets(envPath, template, dryRun, feature.envKeys);
    if (generated.length > 0) {
      say(`${dryRun ? 'Would generate' : 'Generated'} ${generated.join(', ')} in ${DEV_ENV_FILE}`);
    }
  } else {
    say(
      `No ${DEV_ENV_FILE} yet: bun run setup creates it with the settings the ${feature.label} needs`,
    );
  }

  if (dryRun) {
    say('Nothing was written (--dry-run).');
    return 0;
  }
  feature.afterEnable?.({ rootDir });
  say(`The ${feature.label} is back. Next:`);
  const steps = [
    'Review the changes: git status, git diff',
    ...(plan.packages.length > 0 ? ['bun install                 (the packages it adds)'] : []),
    'bun run db:generate         (a migration for the tables it brings back)',
    'bun run env dev db:migrate  (your own database; the server refuses to start without it)',
    'bun run openapi:update      (the API contract with its routes)',
    'bun run validate:full',
  ];
  steps.forEach((step, index) => {
    log(`  ${String(index + 1)}. ${step}`);
  });
  return 0;
};
