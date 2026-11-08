import { afterEach, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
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
  replayBoth,
  resolveUpstreamRef,
  setupRecordOf,
  UpstreamError,
} from './feature-enable';
import { type Feature, FEATURES, planFeature } from './feature-prune';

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

  it('a shared file the project deleted is a problem', () => {
    const { project, ...replays } = fixture();
    rmSync(join(project, 'docs/guide.md'));
    expect(planFeatureEnable(project, partner, replays).problems).toEqual([
      'docs/guide.md: the project deleted this file but the partner gateway changes it',
    ]);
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
});

describe('a real replay of setup on this repository', () => {
  it('restores the partner gateway into the project that setup --no-partner leaves, with no conflict', () => {
    const repo = join(import.meta.dir, '../..');
    const replays = replayBoth(repo, partner, gitUpstream(repo, 'HEAD'));
    const project = scratch();
    try {
      expect(existsSync(join(replays.without, 'src/modules/partner-gateway'))).toBe(false);
      expect(existsSync(join(replays.with, 'src/modules/partner-gateway'))).toBe(true);

      // The project is what setup left without the gateway.
      cpSync(replays.without, project, {
        recursive: true,
        filter: (source) => !source.endsWith('node_modules'),
      });
      const plan = planFeatureEnable(project, partner, replays);
      expect(plan.problems).toEqual([]);
      expect(plan.merged).toBeGreaterThan(20);
      apply(project, plan);
      const generated = ['package.json', 'CHANGELOG.md', 'bun.lock'];
      for (const file of listing(replays.with)) {
        if (generated.includes(file) || /^(drizzle|docs\/api)\//.test(file)) continue;
        if (file.split('/').at(-1)?.startsWith('.env') && !file.endsWith('.env.example')) continue;
        expect(readFileSync(join(project, file), 'utf-8')).toBe(
          readFileSync(join(replays.with, file), 'utf-8'),
        );
      }
    } finally {
      replays.cleanup();
    }
  }, 180_000);
});
