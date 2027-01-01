import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  type Feature,
  FEATURES,
  FeatureMarkerError,
  planFeature,
  pruneRegions,
  recordedFeatures,
  withoutFeatureEntries,
  withoutLockedPackages,
} from './feature-prune';

const { partner, files } = FEATURES;

/** A second feature that exists only here: proves a new one is one registry entry (D84). */
const demo: Feature = {
  name: 'demo',
  label: 'demo feature',
  only: ['src/modules/demo', 'src/config/demo.config.ts'],
  scripts: ['demo:run'],
  envKeys: ['DEMO_KEY'],
  afterEnable: () => undefined,
};

const TS = [
  'const a = 1;',
  '  // partner:start',
  '  const partner = 2;',
  '  // partner:end',
  'const b = 3;',
].join('\n');

describe('pruneRegions', () => {
  it('keeps the region without its markers, or drops it whole', () => {
    expect(pruneRegions(TS, 'src/a.ts', partner, true)).toEqual({
      content: 'const a = 1;\n  const partner = 2;\nconst b = 3;',
      regions: 1,
    });
    expect(pruneRegions(TS, 'src/a.ts', partner, false)).toEqual({
      content: 'const a = 1;\nconst b = 3;',
      regions: 1,
    });
  });

  it('uses the comment style of the file and keeps CRLF line endings', () => {
    const env = 'A=1\r\n# partner:start\r\nPARTNER_X=\r\n# partner:end\r\nB=2';
    expect(pruneRegions(env, '.env.example', partner, false).content).toBe('A=1\r\nB=2');
    const md = 'Intro\n<!-- partner:start -->\nPartner guide\n<!-- partner:end -->\nEnd';
    expect(pruneRegions(md, 'docs/a.md', partner, false).content).toBe('Intro\nEnd');
    // Another style's marker is plain text; an unknown file type is never touched.
    expect(pruneRegions(TS, 'docs/a.md', partner, false).regions).toBe(0);
    expect(pruneRegions(TS, 'data.json', partner, false).content).toBe(TS);
  });

  it('Markdown: a line ending with the line marker is kept without it, or dropped', () => {
    const md =
      '```text\n├── a/\n├── partner/   # gateway <!-- partner -->\n```\nSee `<!-- partner -->`.';
    expect(pruneRegions(md, 'docs/a.md', partner, true)).toEqual({
      content: '```text\n├── a/\n├── partner/   # gateway\n```\nSee `<!-- partner -->`.',
      regions: 1,
    });
    expect(pruneRegions(md, 'docs/a.md', partner, false).content).toBe(
      '```text\n├── a/\n```\nSee `<!-- partner -->`.',
    );
  });

  it('Markdown: a hidden no-partner line shows only without the gateway', () => {
    const md =
      '| R1 | Partner rule | [test:x] | <!-- partner -->\n<!-- no-partner: | R1 | Removed | [review-only] | -->\n| R2 | Next |';
    expect(pruneRegions(md, 'docs/a.md', partner, true).content).toBe(
      '| R1 | Partner rule | [test:x] |\n| R2 | Next |',
    );
    expect(pruneRegions(md, 'docs/a.md', partner, false)).toEqual({
      content: '| R1 | Removed | [review-only] |\n| R2 | Next |',
      regions: 2,
    });
  });

  it('takes # markers in the files that have no extension', () => {
    const text = 'RUN a\n# files:start\nRUN mkdir /data\n# files:end\nUSER bun';
    for (const file of ['Dockerfile', '.gitignore', '.dockerignore']) {
      expect(pruneRegions(text, file, files, false).content).toBe('RUN a\nUSER bun');
    }
    expect(pruneRegions(text, 'LICENSE', files, false).regions).toBe(0);
  });

  it('a marker inside a line is not a marker', () => {
    const text = "const doc = '// partner:start';\nconst x = 1;";
    expect(pruneRegions(text, 'src/a.ts', partner, false)).toEqual({ content: text, regions: 0 });
  });

  it('refuses an unclosed, unopened or nested region', () => {
    expect(() => pruneRegions('// partner:start\nx', 'src/a.ts', partner, true)).toThrow(
      'src/a.ts:1: "// partner:start" is never closed',
    );
    expect(() => pruneRegions('x\n// partner:end', 'src/a.ts', partner, true)).toThrow(
      'src/a.ts:2: "// partner:end" without',
    );
    expect(() =>
      pruneRegions('// partner:start\n// partner:start\n// partner:end', 'src/a.ts', partner, true),
    ).toThrow(FeatureMarkerError);
  });

  it('regions of two features sit side by side or inside each other (D84)', () => {
    const both = [
      'a',
      '// partner:start',
      'p1',
      '// demo:start',
      'both',
      '// demo:end',
      'p2',
      '// partner:end',
      '// demo:start',
      'd',
      '// demo:end',
      'z',
    ].join('\n');
    // Each feature prunes by its own markers and leaves the other feature's lines as plain text.
    const withoutPartner = pruneRegions(both, 'src/a.ts', partner, false);
    expect(withoutPartner.content).toBe(['a', '// demo:start', 'd', '// demo:end', 'z'].join('\n'));
    expect(pruneRegions(withoutPartner.content, 'src/a.ts', demo, false).content).toBe('a\nz');
    const withPartner = pruneRegions(both, 'src/a.ts', partner, true);
    expect(pruneRegions(withPartner.content, 'src/a.ts', demo, true).content).toBe(
      'a\np1\nboth\np2\nd\nz',
    );
    // The same feature still may not nest in itself.
    expect(() => pruneRegions('// demo:start\n// demo:start', 'src/a.ts', demo, true)).toThrow(
      FeatureMarkerError,
    );
  });
});

describe('the pruning code is generic (D84)', () => {
  it.each(Object.keys(FEATURES))(
    'names %s only in its FEATURES entry: one entry, no rewrite',
    (name) => {
      const source = readFileSync(join(import.meta.dir, 'feature-prune.ts'), 'utf-8');
      const entry = /export const FEATURES = \{[\s\S]*?\n\} as const satisfies/;
      expect(entry.test(source)).toBe(true);
      const code = source
        .replace(entry, '')
        .split('\n')
        .filter((line) => !/^\s*(\/\*\*|\*|\/\/)/.test(line))
        .join('\n')
        .replaceAll('FEATURES.partner', '');
      // As a word of code: `files` is also an everyday word.
      expect(
        code.match(new RegExp(`.*(['"\\x60]${name}['"\\x60]|\\b${name}\\.).*`, 'gi')) ?? [],
      ).toEqual([]);
    },
  );
});

describe('withoutFeatureEntries', () => {
  it('drops the scripts and packages of the feature only, formatted like package.json', () => {
    const before = JSON.stringify(
      { name: 'x', scripts: { dev: 'bun dev', 'partner:sign': 'bun s', 'scaffold:partner': 'b' } },
      null,
      2,
    );
    expect(withoutFeatureEntries(before, partner)).toBe(
      `${JSON.stringify({ name: 'x', scripts: { dev: 'bun dev' } }, null, 2)}\n`,
    );
    const packages = JSON.stringify({ dependencies: { hono: '4', 'demo-lib': '1' } });
    expect(
      JSON.parse(withoutFeatureEntries(packages, { ...demo, dependencies: ['demo-lib'] })),
    ).toEqual({ dependencies: { hono: '4' } });
    const dev = JSON.stringify({ devDependencies: { knip: '6', 'demo-reader': '9' } });
    expect(
      JSON.parse(withoutFeatureEntries(dev, { ...demo, devDependencies: ['demo-reader'] })),
    ).toEqual({ devDependencies: { knip: '6' } });
  });
});

describe('withoutLockedPackages', () => {
  // Shaped like Bun writes it, trailing commas included.
  const lock = [
    '{',
    '  "lockfileVersion": 1,',
    '  "workspaces": {',
    '    "": {',
    '      "name": "x",',
    '      "dependencies": {',
    '        "hono": "4",',
    '        "sheet": "1",',
    '      },',
    '      "devDependencies": {',
    '        "reader": "9",',
    '      },',
    '    },',
    '  },',
    '  "packages": {',
    '    "hono": ["hono@4", "", { "dependencies": { "shared": "1" } }, "sha"],',
    '    "reader": ["reader@9", "", { "dependencies": { "shared": "1", "zip": "1" } }, "sha"],',
    '    "shared": ["shared@1", "", {}, "sha"],',
    '    "sheet": ["sheet@1", "", {}, "sha"],',
    '    "zip": ["zip@1", "", { "dependencies": { "inner": "2" } }, "sha"],',
    '    "zip/inner": ["inner@2", "", {}, "sha"],',
    '    "inner": ["inner@1", "", {}, "sha"],',
    '  }',
    '}',
    '',
  ].join('\n');

  it('drops the packages and what only they needed, and keeps what another package needs', () => {
    const pruned = withoutLockedPackages(lock, ['sheet', 'reader']);
    const lines = lock.split('\n').filter((line) => !pruned.split('\n').includes(line));
    expect(lines.map((line) => line.trim())).toEqual([
      '"sheet": "1",',
      '"reader": "9",',
      '"reader": ["reader@9", "", { "dependencies": { "shared": "1", "zip": "1" } }, "sha"],',
      '"sheet": ["sheet@1", "", {}, "sha"],',
      '"zip": ["zip@1", "", { "dependencies": { "inner": "2" } }, "sha"],',
      '"zip/inner": ["inner@2", "", {}, "sha"],',
      '"inner": ["inner@1", "", {}, "sha"],',
    ]);
    expect(withoutLockedPackages(lock, [])).toBe(lock);
  });

  it('a scope is no parent: from `@x/a`, `b` is the package `b`, not `@x/b`', () => {
    const scoped = [
      '{',
      '  "workspaces": {',
      '    "": {',
      '      "dependencies": {',
      '        "@x/a": "1",',
      '        "@x/b": "1",',
      '      },',
      '    },',
      '  },',
      '  "packages": {',
      '    "@x/a": ["@x/a@1", "", { "dependencies": { "b": "1" } }, "sha"],',
      '    "@x/b": ["@x/b@1", "", {}, "sha"],',
      '    "b": ["b@1", "", {}, "sha"],',
      '  }',
      '}',
    ].join('\n');
    const pruned = withoutLockedPackages(scoped, ['@x/b']);
    expect(pruned).toContain('"b": ["b@1"');
    expect(pruned).not.toContain('"@x/b"');
  });
});

describe('recordedFeatures', () => {
  const pkg = (boilerplate?: unknown): string => JSON.stringify({ name: 'x', boilerplate });

  it('reads boilerplate.features, and the boolean `partner` of a project set up before D84', () => {
    expect(recordedFeatures(pkg({ features: { partner: false, demo: true } }))).toEqual({
      partner: false,
      demo: true,
    });
    expect(recordedFeatures(pkg({ version: '2.1.0', partner: true }))).toEqual({ partner: true });
    expect(recordedFeatures(pkg({ version: '2.1.0' }))).toEqual({});
  });

  it('features wins over the old boolean; the boilerplate itself has none', () => {
    expect(recordedFeatures(pkg({ partner: true, features: { partner: false } }))).toEqual({
      partner: false,
    });
    expect(recordedFeatures(JSON.stringify({ name: 'x' }))).toBeUndefined();
  });
});

describe('planFeature (on a temporary tree)', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  const tree = (files: Record<string, string>, present: readonly Feature[] = [partner]): string => {
    const root = mkdtempSync(join(tmpdir(), 'feature-prune-'));
    roots.push(root);
    const all: Record<string, string> = {
      'package.json': JSON.stringify({
        name: 'x',
        scripts: { 'partner:sign': 'bun s', 'demo:run': 'bun d' },
      }),
      ...files,
    };
    for (const feature of present) {
      for (const path of feature.only) all[`${path}${path.includes('.') ? '' : '/keep.ts'}`] = '';
    }
    for (const [path, content] of Object.entries(all)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    return root;
  };

  it('with the feature: only the markers go; without: regions, `only` paths and scripts', () => {
    const root = tree({ 'src/app.ts': TS, 'docs/guide.md': 'Guide' });
    const kept = planFeature(root, partner, true);
    expect(kept.problems).toEqual([]);
    expect(kept.remove).toEqual([]);
    expect([...kept.edits.keys()]).toEqual(['src/app.ts']);

    const pruned = planFeature(root, partner, false);
    expect(pruned.problems).toEqual([]);
    expect(pruned.remove).toEqual([...partner.only]);
    expect(pruned.edits.get('src/app.ts')).toBe('const a = 1;\nconst b = 3;');
    expect(pruned.edits.get('package.json')).not.toContain('partner:sign');
  });

  it('without a feature that brings packages, bun.lock loses them too', () => {
    const withPackages = { ...partner, dependencies: ['sheet'], devDependencies: ['reader'] };
    const lock = [
      '{',
      '  "workspaces": {',
      '    "": {',
      '      "dependencies": {',
      '        "sheet": "1",',
      '      },',
      '      "devDependencies": {',
      '        "reader": "9",',
      '      },',
      '    },',
      '  },',
      '  "packages": {',
      '    "reader": ["reader@9", "", {}, "sha"],',
      '    "sheet": ["sheet@1", "", {}, "sha"],',
      '  }',
      '}',
    ].join('\n');
    const root = tree({ 'src/app.ts': TS, 'bun.lock': lock });
    expect(planFeature(root, withPackages, true).edits.has('bun.lock')).toBe(false);
    const pruned = planFeature(root, withPackages, false).edits.get('bun.lock') ?? '';
    expect(pruned).not.toContain('sheet');
    expect(pruned).not.toContain('reader');
  });

  it('fails on a feature line outside a region, a bad marker, a missing `only` path', () => {
    const root = tree(
      {
        'src/app.ts': TS,
        'test/a.test.ts': "it('partner ping', () => {});",
        'src/b.ts': '// partner:start',
        'docs/guide.md': 'A partner guide is allowed outside src/ and test/',
      },
      [],
    );
    const problems = planFeature(root, partner, true).problems;
    expect(problems).toContain(
      'src/b.ts:1: "// partner:start" is never closed by "// partner:end"',
    );
    expect(problems).toContain(
      "test/a.test.ts:1: partner outside a marked region: it('partner ping', () => {});",
    );
    expect(problems).toContain(`${partner.only[0]}: not found (partner only)`);
    expect(problems.some((problem) => problem.startsWith('docs/guide.md'))).toBe(false);
  });

  it('a feature named with an everyday word is traced by its own pattern', () => {
    const root = tree(
      {
        'src/app.ts': '// files:start\nconst a = 1;\n// files:end\n// lists the files of a folder',
        'src/leak.ts':
          "import { fileStorage } from './core/files';\nconst path = env.FILES_DISK_PATH;",
      },
      [files],
    );
    expect(planFeature(root, files, false).problems).toEqual([
      "src/leak.ts:1: files outside a marked region: import { fileStorage } from './core/files';",
      'src/leak.ts:2: files outside a marked region: const path = env.FILES_DISK_PATH;',
    ]);
  });

  it('a part inside an example goes with the feature, and may be gone before (setup removes examples first)', () => {
    const app = '// files:start\nconst a = 1;\n// files:end';
    const attachments = 'src/modules/projects/project-attachments';
    const kept = tree({ 'src/app.ts': app, [`${attachments}/a.ts`]: 'fileStorage' }, [files]);
    expect(planFeature(kept, files, false)).toMatchObject({
      problems: [],
      remove: [...files.only, attachments],
    });

    const removedBefore = tree({ 'src/app.ts': app }, [files]);
    expect(planFeature(removedBefore, files, false)).toMatchObject({
      problems: [],
      remove: [...files.only],
    });
    expect(planFeature(removedBefore, files, true).problems).toEqual([]);
  });

  it('a boilerplate without markers is drift; an initialized project is left alone', () => {
    expect(planFeature(tree({ 'src/app.ts': 'const a = 1;' }), partner, true).problems).toEqual([
      'no partner markers found in the boilerplate',
    ]);

    for (const boilerplate of [{ partner: true }, { features: { partner: true } }]) {
      const project = tree({
        'package.json': JSON.stringify({ name: 'x', boilerplate }),
        'src/app.ts': "const partner = 'kept by the project';",
      });
      expect(planFeature(project, partner, true)).toEqual({
        edits: new Map(),
        remove: [],
        regions: 0,
        problems: [],
      });
      expect(planFeature(project, partner, false).problems).toEqual([
        'the partner markers were removed by an earlier setup: remove the partner gateway by hand (docs/standards/project-setup.md)',
      ]);
    }
  });

  it('a second feature is one registry entry: same file, own markers, own traces (D84)', () => {
    const app = [
      'const a = 1;',
      '// partner:start',
      'const partnerOnly = 2;',
      '// partner:end',
      '// demo:start',
      'const demoOnly = 3;',
      '// demo:end',
    ].join('\n');
    const root = tree({ 'src/app.ts': app }, [partner, demo]);

    const withoutDemo = planFeature(root, demo, false);
    expect(withoutDemo.problems).toEqual([]);
    expect(withoutDemo.remove).toEqual([...demo.only]);
    expect(withoutDemo.edits.get('src/app.ts')).toBe(
      ['const a = 1;', '// partner:start', 'const partnerOnly = 2;', '// partner:end'].join('\n'),
    );
    const scripts = JSON.parse(withoutDemo.edits.get('package.json') ?? '{}') as {
      scripts: Record<string, string>;
    };
    expect(Object.keys(scripts.scripts)).toEqual(['partner:sign']);

    // Planning demo does not flag the partner lines, and the other way round.
    expect(planFeature(root, partner, false).problems).toEqual([]);

    const leaked = tree({ 'src/app.ts': `${app}\nconst demoLeak = 4;` }, [partner, demo]);
    expect(planFeature(leaked, demo, false).problems).toEqual([
      'src/app.ts:5: demo outside a marked region: const demoLeak = 4;',
    ]);
  });
});
