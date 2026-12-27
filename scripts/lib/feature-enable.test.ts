import { afterEach, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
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
import { dirname, join, relative } from 'node:path';
import {
  type EnablePlan,
  gitMergeFile,
  gitUpstream,
  planFeatureEnable,
  replayArgs,
  resolveUpstreamRef,
  runFeatureEnable,
  replayBoth,
  setupRecordOf,
  UpstreamError,
  type UpstreamSource,
} from './feature-enable';
import { type Feature, FEATURES, planFeature, recordedFeatures } from './feature-prune';

const { partner } = FEATURES;

const demo: Feature = {
  name: 'demo',
  label: 'demo feature',
  only: ['src/modules/demo'],
  scripts: [],
  envKeys: [],
};

/** Example lines (`// example`) sit right next to the partner regions, as in the real src/app.ts. */
const APP = [
  'import { a } from "./a";',
  'import { example } from "./example"; // example',
  '// partner:start',
  'import { gateway } from "./gateway";',
  '// partner:end',
  'import { other } from "./other"; // example',
  '',
  'export const app = [a];',
  '// partner:start',
  'app.push(gateway);',
  '// partner:end',
  'app.push(example); // example',
  '',
  'export default app;',
  '',
  'export const tail = 1;',
].join('\n');

const ENV = [
  'APP_NAME=x',
  '# partner:start',
  'PARTNER_SECRET_KEYS=',
  '# partner:end',
  'PORT=1',
].join('\n');

const GUIDE = [
  '# Guide',
  '<!-- partner:start -->',
  'Partners sign requests.',
  '<!-- partner:end -->',
].join('\n');

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const scratch = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'feature-enable-'));
  roots.push(root);
  return root;
};

const put = (root: string, files: Record<string, string>): void => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
};

const partnerFiles = Object.fromEntries(
  partner.only.map((path) => [`${path}${path.includes('.') ? '' : '/keep.ts'}`, `// ${path}`]),
);

/** A boilerplate checkout: marked shared files, the partner's own files, generated files. */
const boilerplate = (): string => {
  const root = scratch();
  put(root, {
    'package.json': JSON.stringify({
      name: 'bp',
      version: '1.0.0',
      scripts: { dev: 'bun dev', 'partner:sign': 'bun sign', 'scaffold:partner': 'bun sp' },
    }),
    'src/app.ts': APP,
    '.env.example': ENV,
    'docs/guide.md': GUIDE,
    'drizzle/0000_init.sql': '-- generated',
    ...partnerFiles,
  });
  return root;
};

/** What `bun run setup` leaves: the example lines gone, the partner kept or pruned (simulated). */
const setupResult = (upstream: string, keepPartner: boolean): string => {
  const root = scratch();
  cpSync(upstream, root, { recursive: true });
  put(root, {
    'src/app.ts': APP.split('\n')
      .filter((line) => !line.endsWith('// example'))
      .join('\n'),
  });
  const plan = planFeature(root, partner, keepPartner);
  expect(plan.problems).toEqual([]);
  for (const path of plan.remove) rmSync(join(root, path), { recursive: true, force: true });
  for (const [file, content] of plan.edits) writeFileSync(join(root, file), content);
  return root;
};

/** A project that ran setup without the partner gateway. */
const projectWithout = (without: string): string => {
  const root = scratch();
  cpSync(without, root, { recursive: true });
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')) as object;
  put(root, {
    'package.json': JSON.stringify({
      ...pkg,
      boilerplate: { version: '1.0.0', features: { partner: false } },
    }),
  });
  return root;
};

const listing = (root: string, dir = root): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.git' || entry.name === 'node_modules') return [];
    return entry.isDirectory()
      ? listing(root, join(dir, entry.name))
      : [relative(root, join(dir, entry.name)).replaceAll('\\', '/')];
  });

const apply = (root: string, plan: EnablePlan): void => {
  for (const [file, content] of plan.edits) writeFileSync(join(root, file), content);
  for (const [file, data] of plan.copies) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), data);
  }
};

const fixture = () => {
  const upstream = boilerplate();
  const without = setupResult(upstream, false);
  const withFeature = setupResult(upstream, true);
  return { without, with: withFeature, project: projectWithout(without) };
};

describe('planFeatureEnable (two setup replays: the base is what setup left)', () => {
  it('restores exactly what a project that kept the partner would have', () => {
    const { project, ...replays } = fixture();
    const plan = planFeatureEnable(project, partner, replays);
    expect(plan.problems).toEqual([]);
    // Its own files (minus docs/api/, left to openapi:update) and the three shared files.
    const own = Object.keys(partnerFiles).filter((file) => !file.startsWith('docs/api/'));
    expect(plan.merged).toBe(own.length + 3);
    apply(project, plan);

    for (const file of listing(replays.with)) {
      if (file === 'package.json' || /^(drizzle|docs\/api)\//.test(file)) continue;
      expect(readFileSync(join(project, file), 'utf-8')).toBe(
        readFileSync(join(replays.with, file), 'utf-8'),
      );
    }
    const pkg = JSON.parse(readFileSync(join(project, 'package.json'), 'utf-8')) as {
      scripts: Record<string, string>;
      boilerplate: { features: Record<string, boolean> };
    };
    expect(pkg.scripts).toEqual({
      dev: 'bun dev',
      'partner:sign': 'bun sign',
      'scaffold:partner': 'bun sp',
    });
    expect(pkg.boilerplate.features).toEqual({ partner: true });
  });

  it('keeps the project’s own changes away from a region (D78)', () => {
    const { project, ...replays } = fixture();
    const app = readFileSync(join(project, 'src/app.ts'), 'utf-8');
    put(project, { 'src/app.ts': `${app}\napp.push(mine);` });

    const plan = planFeatureEnable(project, partner, replays);
    expect(plan.problems).toEqual([]);
    expect(plan.edits.get('src/app.ts')).toBe(
      `${readFileSync(join(replays.with, 'src/app.ts'), 'utf-8')}\napp.push(mine);`,
    );
  });

  it('a project change right next to a region conflicts: nothing is written, the file is named (D81)', () => {
    const { project, ...replays } = fixture();
    put(project, {
      'src/app.ts': readFileSync(join(project, 'src/app.ts'), 'utf-8').replace(
        'import { a } from "./a";',
        'import { a } from "./renamed";',
      ),
    });

    const plan = planFeatureEnable(project, partner, replays);
    expect(plan.problems).toHaveLength(1);
    expect(plan.problems[0]).toContain('src/app.ts: 1 conflict(s)');
    expect(plan.edits.size).toBe(0);
    expect(plan.copies.size).toBe(0);
  });

  it('never overwrites a feature file the project changed; the same content is fine', () => {
    const { project, ...replays } = fixture();
    const [first, second] = Object.keys(partnerFiles);
    put(project, { [first]: '// my own version', [second]: `// ${partner.only[1]}` });

    const plan = planFeatureEnable(project, partner, replays);
    expect(plan.problems).toEqual([
      `${first}: exists in the project and differs from the boilerplate (not overwritten)`,
    ]);
  });

  it('leaves generated, local and project-owned files alone', () => {
    const { project, ...replays } = fixture();
    put(replays.with, {
      'drizzle/0000_init.sql': '-- the replay wrote another one',
      'docs/api/partner.md': '# regenerated by openapi:update',
      'CHANGELOG.md': 'the replay’s own changelog',
      '.env.dev': 'SECRET=from-the-replay',
    });
    const plan = planFeatureEnable(project, partner, replays);
    expect(plan.problems).toEqual([]);
    for (const skipped of [
      'drizzle/0000_init.sql',
      'docs/api/partner.md',
      'CHANGELOG.md',
      '.env.dev',
    ]) {
      expect(plan.edits.has(skipped)).toBe(false);
      expect(plan.copies.has(skipped)).toBe(false);
    }
  });

  it('refuses an enabled feature, a checkout that is not a project, and a redefined script', () => {
    const { project, ...replays } = fixture();

    const notAProject = scratch();
    put(notAProject, { 'package.json': JSON.stringify({ name: 'bp' }) });
    expect(planFeatureEnable(notAProject, partner, replays).problems).toEqual([
      'package.json has no "boilerplate": run bun run setup first',
    ]);

    for (const boilerplateRecord of [{ partner: true }, { features: { partner: true } }]) {
      const enabled = scratch();
      put(enabled, { 'package.json': JSON.stringify({ boilerplate: boilerplateRecord }) });
      expect(planFeatureEnable(enabled, partner, replays).problems).toEqual([
        'the partner gateway is already enabled (package.json → boilerplate.features)',
      ]);
    }

    const pkg = JSON.parse(readFileSync(join(project, 'package.json'), 'utf-8')) as {
      scripts: Record<string, string>;
    };
    pkg.scripts['partner:sign'] = 'bun other';
    put(project, { 'package.json': JSON.stringify(pkg) });
    expect(planFeatureEnable(project, partner, replays).problems).toContain(
      'package.json script "partner:sign": the project has another command (not overwritten)',
    );
  });

  it('adds the packages of the feature, sorted; one the project already has keeps its version', () => {
    const { project, ...replays } = fixture();
    const withEntries = (root: string, entries: object): void => {
      const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')) as object;
      put(root, { 'package.json': JSON.stringify({ ...pkg, ...entries }) });
    };
    withEntries(replays.without, { dependencies: { hono: '4.0.0' } });
    withEntries(replays.with, {
      dependencies: { hono: '4.0.0', sheets: '1.2.0', pdf: '3.0.0', shared: '1.0.0' },
      devDependencies: { 'pdf-reader': '2.0.0' },
    });
    // hono is newer here, `shared` is a developer tool here: both are the project's business.
    withEntries(project, {
      dependencies: { hono: '4.1.0', zod: '4.0.0', pdf: '3.1.0' },
      devDependencies: { shared: '1.0.0' },
    });

    const plan = planFeatureEnable(project, partner, replays);
    expect(plan.problems).toEqual([]);
    expect(plan.packages).toEqual(['sheets@1.2.0', 'pdf-reader@2.0.0']);
    expect(plan.keptPackages).toEqual(['pdf 3.1.0 (the feature: 3.0.0)']);
    const written = JSON.parse(plan.edits.get('package.json') ?? '{}') as Record<string, object>;
    expect(Object.entries(written.dependencies)).toEqual([
      ['hono', '4.1.0'],
      ['pdf', '3.1.0'],
      ['sheets', '1.2.0'],
      ['zod', '4.0.0'],
    ]);
    expect(Object.entries(written.devDependencies)).toEqual([
      ['pdf-reader', '2.0.0'],
      ['shared', '1.0.0'],
    ]);
  });

  it('a shared code file the project deleted is a problem', () => {
    const { project, ...replays } = fixture();
    rmSync(join(project, 'src/app.ts'));
    expect(planFeatureEnable(project, partner, replays).problems).toEqual([
      'src/app.ts: the project deleted this file but the partner gateway changes it',
    ]);
  });

  it('documentation the project deleted or rewrote is listed, and the code still comes back', () => {
    const { project, ...replays } = fixture();
    const guide = partner.only.find((path) => path.endsWith('.md')) ?? '';
    rmSync(join(project, 'docs/guide.md'));
    put(project, { [guide]: '# Our own guide' });
    const deleted = planFeatureEnable(project, partner, replays);
    expect(deleted.problems).toEqual([]);
    expect([...deleted.manual].sort()).toEqual(
      [
        'docs/guide.md: the project deleted this file but the partner gateway changes it',
        `${guide}: exists in the project and differs from the boilerplate (not overwritten)`,
      ].sort(),
    );
    expect(deleted.edits.has('src/app.ts')).toBe(true);
    expect(deleted.edits.has('docs/guide.md')).toBe(false);
    expect(deleted.copies.has(guide)).toBe(false);

    put(project, { 'docs/guide.md': '# Mine now' });
    const rewritten = planFeatureEnable(project, partner, replays);
    expect(rewritten.problems).toEqual([]);
    expect(rewritten.manual).toContainEqual(
      expect.stringContaining('docs/guide.md: 1 conflict(s)'),
    );
    expect(rewritten.edits.has('docs/guide.md')).toBe(false);
  });
});

describe('what the replay needs', () => {
  it('reads the recorded answers, or stands in for a project from before them', () => {
    const recorded = scratch();
    put(recorded, {
      'package.json': JSON.stringify({
        name: 'renamed-later',
        boilerplate: { setup: { name: 'order-service', title: 'Order API', keepExamples: true } },
      }),
    });
    expect(setupRecordOf(recorded)).toEqual({
      name: 'order-service',
      title: 'Order API',
      keepExamples: true,
    });

    const older = scratch();
    put(older, { 'package.json': JSON.stringify({ name: 'acme-pay', boilerplate: {} }) });
    expect(setupRecordOf(older)).toEqual({
      name: 'acme-pay',
      title: 'Acme Pay',
      keepExamples: false,
    });
    put(older, { 'src/modules/orders/keep.ts': '' });
    expect(setupRecordOf(older).keepExamples).toBe(true);
  });

  it('builds the setup flags: the target pruned or kept, every other pruned feature stays pruned', () => {
    const record = { name: 'acme-pay', title: 'Acme Pay', keepExamples: false };
    const known = [partner, demo];
    expect(replayArgs(record, { partner: false, demo: false }, partner, false, known)).toEqual([
      'acme-pay',
      '--title=Acme Pay',
      '--no-partner',
      '--no-demo',
    ]);
    expect(
      replayArgs(
        { ...record, keepExamples: true },
        { partner: false, demo: true },
        partner,
        true,
        known,
      ),
    ).toEqual(['acme-pay', '--title=Acme Pay', '--keep-examples']);
    // A feature the project never recorded is kept.
    expect(replayArgs(record, {}, partner, true, known)).toEqual(['acme-pay', '--title=Acme Pay']);
  });
});

describe('the setup replay (with a small setup of its own)', () => {
  /** A release whose setup records its arguments, or fails when `body` says so. */
  const release = (body: string, exported: string[] = []): UpstreamSource => ({
    export: (dir) => {
      exported.push(dir);
      put(dir, { 'scripts/setup.ts': body });
    },
  });
  const RECORDS = `await Bun.write('args.json', JSON.stringify(Bun.argv.slice(2)));`;
  const project = (): string => {
    const root = scratch();
    put(root, {
      'package.json': JSON.stringify({
        name: 'shop',
        boilerplate: {
          features: { partner: false, demo: false },
          setup: { name: 'shop', title: 'Shop API', keepExamples: false },
        },
      }),
      'node_modules/dep/index.js': '',
    });
    return root;
  };

  it('runs the release’s own setup twice, without and with the feature; cleanup removes both', () => {
    const replays = replayBoth(project(), partner, release(RECORDS), [partner, demo]);
    const argsOf = (dir: string): unknown =>
      JSON.parse(readFileSync(join(dir, 'args.json'), 'utf-8'));
    expect(argsOf(replays.without)).toEqual([
      'shop',
      '--title=Shop API',
      '--no-partner',
      '--no-demo',
    ]);
    expect(argsOf(replays.with)).toEqual(['shop', '--title=Shop API', '--no-demo']);
    // Linked from the project, not installed again.
    expect(existsSync(join(replays.with, 'node_modules/dep/index.js'))).toBe(true);
    replays.cleanup();
    expect(existsSync(replays.without)).toBe(false);
    expect(existsSync(replays.with)).toBe(false);
  });

  it('a setup that fails is reported with its output, and nothing is left behind', () => {
    const root = project();
    const exported: string[] = [];
    const failing = release(`console.error('no such option'); process.exit(3);`, exported);
    const replay = () => replayBoth(root, partner, failing);
    expect(replay).toThrow(UpstreamError);
    expect(replay).toThrow('no such option');
    expect(exported).toHaveLength(2);
    expect(exported.filter((dir) => existsSync(dir))).toEqual([]);
    // The link was removed, not what it points to.
    expect(existsSync(join(root, 'node_modules/dep/index.js'))).toBe(true);
  });
});

describe('the boilerplate from git (D79)', () => {
  const run = (cwd: string, ...args: string[]): string => {
    const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      encoding: 'utf-8',
    });
    expect(result.status).toBe(0);
    return result.stdout.trim();
  };

  it('resolves the recorded commit, then the release tag, else says what to run', () => {
    const repo = boilerplate();
    run(repo, 'init', '-q', '-b', 'main');
    run(repo, 'add', '.');
    run(repo, 'commit', '-q', '-m', 'release');
    run(repo, 'tag', 'v1.0.0');
    const commit = run(repo, 'rev-parse', 'HEAD');

    const project = scratch();
    run(project, 'init', '-q', '-b', 'main');
    run(project, 'remote', 'add', 'upstream', repo);
    run(project, 'fetch', '-q', 'upstream', '--tags');
    const record = (boilerplateRecord: object): void => {
      put(project, { 'package.json': JSON.stringify({ boilerplate: boilerplateRecord }) });
    };

    record({ version: '1.0.0', commit });
    expect(resolveUpstreamRef(project)).toBe(commit);
    record({ version: '1.0.0' });
    expect(resolveUpstreamRef(project)).toBe('v1.0.0');
    record({ version: '9.9.9', commit: 'f'.repeat(40) });
    expect(() => resolveUpstreamRef(project)).toThrow(UpstreamError);
    expect(() => resolveUpstreamRef(project)).toThrow('git fetch upstream --tags');
    put(project, { 'package.json': JSON.stringify({ name: 'x' }) });
    expect(() => resolveUpstreamRef(project)).toThrow('not a project set up from the boilerplate');

    const out = scratch();
    gitUpstream(project, 'v1.0.0').export(join(out, 'tree'));
    expect(readFileSync(join(out, 'tree/src/app.ts'), 'utf-8')).toBe(APP);
    expect(() => {
      gitUpstream(project, 'v7.7.7').export(join(out, 'none'));
    }).toThrow(UpstreamError);
  });

  it('merges with git merge-file: clean, and with a conflict count', () => {
    expect(gitMergeFile('a\nmine\nc\nx\ny', 'a\nb\nc\nx\ny', 'a\nb\nc\nx\ny\nz')).toEqual({
      content: 'a\nmine\nc\nx\ny\nz',
      conflicts: 0,
    });
    const conflict = gitMergeFile('mine', 'base', 'theirs');
    expect(conflict.conflicts).toBe(1);
    expect(conflict.content).toContain('<<<<<<< project');
  });

  it('keeps both additions above a scaffold marker, and nothing else that conflicts', () => {
    const list = (...added: string[]): string =>
      ['head', 'users', ...added, '  // scaffold:v1-routes — keep it', 'tail', ''].join('\n');
    expect(gitMergeFile(list('orders', 'zones'), list(), list('gateway'))).toEqual({
      content: list('gateway', 'orders', 'zones'),
      conflicts: 0,
    });
    // The project changed the line above the marker: not only an addition.
    const changed = list('orders').replace('users', 'people');
    expect(gitMergeFile(changed, list(), list('gateway')).conflicts).toBe(1);
    // An ordinary list, without the marker.
    const plain = (text: string): string => text.replace('// scaffold:v1-routes', '// routes');
    expect(
      gitMergeFile(plain(list('orders')), plain(list()), plain(list('gateway'))).conflicts,
    ).toBe(1);
    // One conflict of each kind: the file still conflicts, with both of them.
    const mixed = gitMergeFile(
      `mine\n1\n2\n3\n${list('orders')}`,
      `base\n1\n2\n3\n${list()}`,
      `theirs\n1\n2\n3\n${list('gateway')}`,
    );
    expect(mixed.conflicts).toBe(2);
  });
});

const git = (cwd: string, ...args: string[]): string => {
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf-8',
  });
  expect(result.status).toBe(0);
  return result.stdout.trim();
};

const LOCAL_ENV = '.env.dev';

describe('runFeatureEnable (the command)', () => {
  /** A fixture project under git, clean, with a local env file git ignores. */
  const committed = () => {
    const { project, ...replays } = fixture();
    put(project, {
      '.gitignore': '.env.*\n!.env.example\n',
      [LOCAL_ENV]: 'JWT_SECRET=kept-as-it-is\n',
    });
    git(project, 'init', '-q', '-b', 'main');
    git(project, 'add', '-A');
    git(project, 'commit', '-q', '-m', 'project');
    let cleaned = 0;
    const deps = (lines: string[]) => ({
      replays: () => ({
        ...replays,
        cleanup: () => {
          cleaned += 1;
        },
      }),
      log: (line: string) => {
        lines.push(line);
      },
    });
    return { project, replays, deps, cleanedCount: () => cleaned };
  };

  it('--dry-run prints the plan and writes nothing', () => {
    const { project, deps, cleanedCount } = committed();
    const lines: string[] = [];
    expect(runFeatureEnable(project, partner, true, deps(lines))).toBe(0);
    expect(git(project, 'status', '--porcelain')).toBe('');
    expect(readFileSync(join(project, LOCAL_ENV), 'utf-8')).toBe('JWT_SECRET=kept-as-it-is\n');
    // The fixture's template declares the keyring only (the real one also its active key id).
    expect(lines).toContain('[feature:enable] Would generate PARTNER_SECRET_KEYS in .env.dev');
    expect(lines.at(-1)).toBe('[feature:enable] Nothing was written (--dry-run).');
    expect(cleanedCount()).toBe(1);
  });

  it('writes the plan, fills the secrets the feature needs (never printed) and says what is next', () => {
    const { project, replays, deps } = committed();
    const lines: string[] = [];
    expect(runFeatureEnable(project, partner, false, deps(lines))).toBe(0);

    expect(readFileSync(join(project, 'src/app.ts'), 'utf-8')).toBe(
      readFileSync(join(replays.with, 'src/app.ts'), 'utf-8'),
    );
    expect(existsSync(join(project, partner.only[0]))).toBe(true);
    const env = readFileSync(join(project, LOCAL_ENV), 'utf-8');
    expect(env).toContain('JWT_SECRET=kept-as-it-is\n');
    const key = /^PARTNER_SECRET_KEYS=(k1:[0-9a-f]{64})$/m.exec(env)?.[1];
    expect(key).toBeDefined();
    expect(lines.join('\n')).not.toContain(key);
    // No package was added, so there is nothing to install.
    expect(lines.slice(-6)).toEqual([
      '[feature:enable] The partner gateway is back. Next:',
      '  1. Review the changes: git status, git diff',
      '  2. bun run db:generate         (a migration for the tables it brings back)',
      '  3. bun run env dev db:migrate  (your own database; the server refuses to start without it)',
      '  4. bun run openapi:update      (the API contract with its routes)',
      '  5. bun run validate:full',
    ]);
  });

  it('names the packages it added and bun install, and a package that kept its version', () => {
    const { project, replays, deps } = committed();
    const pkgOf = (root: string) =>
      JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')) as object;
    put(replays.with, {
      'package.json': JSON.stringify({
        ...pkgOf(replays.with),
        dependencies: { sheets: '1.2.0', pdf: '3.0.0' },
      }),
    });
    put(project, {
      'package.json': JSON.stringify({ ...pkgOf(project), dependencies: { pdf: '3.1.0' } }),
    });
    git(project, 'commit', '-q', '-am', 'pdf of our own');
    for (const dryRun of [true, false]) {
      const lines: string[] = [];
      expect(runFeatureEnable(project, partner, dryRun, deps(lines))).toBe(0);
      expect(lines).toContain(
        `[feature:enable] ${dryRun ? 'Would add' : 'Added'} to package.json: sheets@1.2.0`,
      );
      expect(lines).toContain(
        '[feature:enable] Your version stays, check that it fits: pdf 3.1.0 (the feature: 3.0.0)',
      );
      const install = '  2. bun install                 (the packages it adds)';
      expect(lines.includes(install)).toBe(!dryRun);
    }
  });

  it('without a local env file it only says that setup creates one', () => {
    const { project, deps } = committed();
    rmSync(join(project, LOCAL_ENV));
    const lines: string[] = [];
    expect(runFeatureEnable(project, partner, false, deps(lines))).toBe(0);
    expect(existsSync(join(project, LOCAL_ENV))).toBe(false);
    expect(lines).toContain(
      '[feature:enable] No .env.dev yet: bun run setup creates it with the settings the partner gateway needs',
    );
  });

  it('runs the feature’s hook after the files are back (tenancy writes its migration there, D84)', () => {
    const { project, deps } = committed();
    const calls: string[] = [];
    const withHook: Feature = {
      ...partner,
      afterEnable: ({ rootDir }) => {
        calls.push(readFileSync(join(rootDir, 'src/app.ts'), 'utf-8'));
      },
    };
    expect(runFeatureEnable(project, withHook, false, deps([]))).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('gateway');
  });

  it('refuses uncommitted changes, a folder without git, a feature already on, a plan with problems', () => {
    const { project, deps } = committed();
    const lines: string[] = [];
    put(project, { 'notes.txt': 'work in progress' });
    expect(runFeatureEnable(project, partner, false, deps(lines))).toBe(1);
    expect(lines.join('\n')).toContain('the working tree has uncommitted changes');
    expect(lines.at(-1)).toBe('[feature:enable] Nothing was written.');
    // --dry-run does not mind them.
    expect(runFeatureEnable(project, partner, true, deps([]))).toBe(0);
    rmSync(join(project, 'notes.txt'));

    const noGit = scratch();
    cpSync(project, noGit, { recursive: true, filter: (source) => !source.endsWith('.git') });
    const noGitLines: string[] = [];
    expect(runFeatureEnable(noGit, partner, false, deps(noGitLines))).toBe(1);
    expect(noGitLines).toContain('  - this is not a git repository');

    const unreachable = (): never => {
      throw new Error('no replay for a feature that is already on');
    };
    for (const boilerplateRecord of [undefined, { features: { partner: true } }]) {
      put(project, { 'package.json': JSON.stringify({ boilerplate: boilerplateRecord }) });
      expect(
        runFeatureEnable(project, partner, true, { replays: unreachable, log: () => undefined }),
      ).toBe(1);
    }
    git(project, 'checkout', '--', 'package.json');

    put(project, { 'src/app.ts': 'export default mine;' });
    git(project, 'commit', '-q', '-am', 'my app');
    const conflictLines: string[] = [];
    expect(runFeatureEnable(project, partner, false, deps(conflictLines))).toBe(1);
    expect(conflictLines.join('\n')).toContain('src/app.ts: 1 conflict(s)');
    expect(git(project, 'status', '--porcelain')).toBe('');
  });

  it('names the documentation it left alone, in both modes', () => {
    const { project, deps } = committed();
    put(project, { 'docs/guide.md': '# Mine now' });
    git(project, 'commit', '-q', '-am', 'my guide');
    for (const dryRun of [true, false]) {
      const lines: string[] = [];
      expect(runFeatureEnable(project, partner, dryRun, deps(lines))).toBe(0);
      expect(lines.join('\n')).toContain(
        `${dryRun ? 'Would leave' : 'Left'} your documentation as it is`,
      );
      expect(lines.join('\n')).toContain('  - docs/guide.md: 1 conflict(s)');
    }
    expect(readFileSync(join(project, 'docs/guide.md'), 'utf-8')).toBe('# Mine now');
  });

  it('a missing boilerplate release is reported, any other failure is not swallowed', () => {
    const { project } = committed();
    const lines: string[] = [];
    const missing = (): never => {
      throw new UpstreamError('run "git fetch upstream --tags"');
    };
    expect(
      runFeatureEnable(project, partner, true, {
        replays: missing,
        log: (line) => lines.push(line),
      }),
    ).toBe(1);
    expect(lines).toContain('  - run "git fetch upstream --tags"');
    const broken = (): never => {
      throw new Error('disk full');
    };
    expect(() =>
      runFeatureEnable(project, partner, true, { replays: broken, log: () => undefined }),
    ).toThrow('disk full');
  });
});

/**
 * Only in the boilerplate: a project's HEAD is already set up, so a clone of it is not something
 * setup can start from. There `bun run acceptance` proves the same (combination 4).
 */
const IS_PROJECT =
  recordedFeatures(readFileSync(join(import.meta.dir, '../../package.json'), 'utf-8')) !==
  undefined;

describe('feature:enable end to end on this repository', () => {
  it.skipIf(IS_PROJECT)(
    'a project set up without the optional features gets exactly what setup would have kept',
    () => {
      const repo = join(import.meta.dir, '../..');
      /** A clone of this repository's HEAD after a real `bun run setup` and one module, committed. */
      const setUp = (flags: readonly string[]): string => {
        const dir = scratch();
        git(dir, 'clone', '-q', repo, '.');
        symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'dir');
        appendFileSync(join(dir, '.git/info/exclude'), 'node_modules\n');
        // Built apart from the call: knip reads the arguments of a spawn written in place as imports
        // and binaries.
        const args = [join('scripts', 'setup.ts'), 'e2e-app', '--title=E2E App', ...flags];
        // A module of its own: its lines go where the gateway's go in the shared files.
        const scaffold = [join('scripts', 'scaffold.ts'), 'module', 'parcels'];
        for (const command of [args, scaffold]) {
          const done = spawnSync('bun', command, {
            cwd: dir,
            stdio: ['ignore', 'pipe', 'pipe'],
            encoding: 'utf-8',
          });
          expect(done.status).toBe(0);
        }
        git(dir, 'add', '-A');
        git(dir, 'commit', '-q', '-m', 'setup');
        return dir;
      };
      const project = setUp(['--no-partner', '--no-files']);
      const kept = setUp([]);
      expect(existsSync(join(project, 'src/modules/partner-gateway'))).toBe(false);
      expect(existsSync(join(project, 'src/core/files'))).toBe(false);

      // One after the other, the first one committed: the command refuses uncommitted changes.
      for (const feature of Object.values(FEATURES)) {
        const lines: string[] = [];
        const code = runFeatureEnable(project, feature, false, { log: (line) => lines.push(line) });
        expect([code, lines.filter((line) => line.startsWith('  - '))]).toEqual([0, []]);
        git(project, 'add', '-A');
        git(project, 'commit', '-q', '-m', `enable ${feature.name}`);
      }

      // Everything but the generated and local files equals the project that kept both.
      const compared = (root: string): string[] =>
        listing(root).filter(
          (file) =>
            !['package.json', 'CHANGELOG.md', 'bun.lock'].includes(file) &&
            !/^(drizzle|docs\/api)\//.test(file) &&
            !(file.split('/').at(-1)?.startsWith('.env') && !file.endsWith('.env.example')),
        );
      expect(compared(project)).toEqual(compared(kept));
      for (const file of compared(kept)) {
        expect(readFileSync(join(project, file), 'utf-8')).toBe(
          readFileSync(join(kept, file), 'utf-8'),
        );
      }
      const pkg = (root: string) =>
        JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')) as {
          scripts: Record<string, string>;
          boilerplate: { features: Record<string, boolean> };
        };
      expect(pkg(project).scripts).toEqual(pkg(kept).scripts);
      expect(pkg(project).boilerplate.features).toEqual({ partner: true, files: true });
      expect(readFileSync(join(project, LOCAL_ENV), 'utf-8')).toMatch(
        /^PARTNER_SECRET_KEYS=k1:[0-9a-f]{64}$/m,
      );
    },
    300_000,
  );
});
