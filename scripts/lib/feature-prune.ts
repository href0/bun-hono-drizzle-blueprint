/**
 * The feature switches of `bun run setup` (D39, D84). A feature (the partner gateway, files) lives
 * in files of its own (`only`) and in marked regions of shared files. With the feature, setup drops
 * only the marker lines; without it, it drops the regions and the files too. The boilerplate's
 * `lint:setup` plans both and fails when a marker is unbalanced or when the pruned `src/`, `test/`
 * or `.env.example` would still mention the feature — so a new line of a feature must be marked.
 *
 * A feature is one entry of FEATURES: a later one (webhook, integration, tenancy) adds an entry and
 * its markers, and no code here changes. Markers carry the feature name and are whole lines
 * (indentation allowed), one region per place, never nested inside a region of the same feature
 * (regions of different features may sit side by side or inside each other):
 * - `// <name>:start` … `// <name>:end` in TypeScript / JavaScript;
 * - `# <name>:start` … `# <name>:end` in `.env.example`, YAML, the `Dockerfile` and ignore files;
 * - `<!-- <name>:start -->` … `<!-- <name>:end -->` in Markdown, and a Markdown line that ends
 *   with the line marker `<!-- <name> -->` — inside a code fence, where a region marker would show —
 *   and a hidden replacement line `<!-- no-<name>: <text> -->` that only a project without the
 *   feature shows.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';

/** What `feature:enable` needs after files and regions are back (a step that is not a file). */
export interface FeatureHookContext {
  rootDir: string;
}

export interface Feature {
  /** Marker name and the word the pruned tree must not contain (case-insensitive): `partner`. */
  name: string;
  /** What the feature is called in messages: `partner gateway`. */
  label: string;
  /**
   * What the pruned tree must not contain instead of `name` (a pattern, case-insensitive), for a
   * feature named with an everyday word.
   */
  trace?: string;
  /** Files and folders only the feature needs: removed when the project starts without it. */
  only: readonly string[];
  /** `package.json` scripts only the feature needs (JSON has no comments to mark). */
  scripts: readonly string[];
  /**
   * Paths of the feature inside an example module: removed with either of them, so an earlier step of
   * setup may have taken them already.
   */
  examples?: readonly string[];
  /** Packages of `package.json` only the feature needs. */
  dependencies?: readonly string[];
  /** Packages only the tests of the feature need (`devDependencies`). */
  devDependencies?: readonly string[];
  /** Settings of `.env.example` the feature needs: the keys `feature:enable` has to fill. */
  envKeys: readonly string[];
  /** Runs after files and regions are back, for a feature that is more than files (tenancy). */
  afterEnable?: (context: FeatureHookContext) => void;
}

export const FEATURES = {
  partner: {
    name: 'partner',
    label: 'partner gateway',
    only: [
      'src/modules/partner-credentials',
      'src/modules/partner-gateway',
      'src/config/partner.config.ts',
      'src/config/partner.ts',
      'src/core/partner',
      'src/database/schema/domain/partner-credentials.schema.ts',
      'src/utils/partner-signature.util.ts',
      'src/utils/partner-signature.util.test.ts',
      'test/partner-credentials.e2e.test.ts',
      'test/partner-gateway.e2e.test.ts',
      'test/partner-guide.test.ts',
      'test/integration/partner.int.ts',
      'test/helpers/partner-signing-vectors.ts',
      'scripts/partner-sign.ts',
      'docs/partner-integration-guide.md',
      'docs/api/partner-credentials.md',
      'docs/api/partner-gateway.md',
      '.agents/skills/scaffold-module/references/partner.md',
    ],
    scripts: ['scaffold:partner', 'partner:sign'],
    envKeys: ['PARTNER_SECRET_KEYS', 'PARTNER_SECRET_ACTIVE_KEY_ID'],
  },
  files: {
    name: 'files',
    label: 'file storage',
    trace:
      '\\bFILES_|TEST_S3_|(core|config|database)/files\\b|files\\.(config|schema|repository)|FileStorage|storage[_-]?key|StoredFile|modules/files\\b|FILE_(ERRORS|LINK_PATH|MESSAGES|PERMISSIONS|TYPES)\\b|FILES_PUBLIC|files:purge|purge-files|files-guide|filesRouter|[pP]roject-?[aA]ttachments?|pdfDownload|PdfDefinition|PDF_CONTENT_TYPE|withoutIdleLimit|orderPdf|orders-pdf|pdf-text',
    only: [
      'src/config/files.config.ts',
      'src/config/files.config.test.ts',
      'src/config/files.ts',
      'src/core/files',
      'src/database/files',
      'src/database/schema/domain/files.schema.ts',
      'src/modules/files',
      'test/helpers/file-storage-contract.ts',
      'test/helpers/s3-server.ts',
      'test/helpers/sample-files.ts',
      'test/helpers/upload-folder.ts',
      'test/helpers/killed-upload.ts',
      'test/helpers/misbehaving-jobs.ts',
      'test/helpers/pdf-text.ts',
      'test/files.e2e.test.ts',
      'test/docker',
      'test/integration/files.int.ts',
      'scripts/purge-files.ts',
      'docs/files-guide.md',
      'docs/standards/files.md',
      'docs/api/files.md',
    ],
    examples: [
      'src/modules/projects/project-attachments',
      'src/database/schema/domain/project-attachments.schema.ts',
      'test/integration/project-attachments.int.ts',
      'test/integration/project-tasks-export.int.ts',
      'test/integration/project-tasks-import.int.ts',
      'test/integration/orders-pdf.int.ts',
      'docs/api/projects/project-attachments.md',
    ],
    scripts: ['files:purge'],
    dependencies: ['hucre', 'pdfmake'],
    devDependencies: ['read-excel-file', 'unpdf', '@types/pdfmake'],
    envKeys: [],
  },
} as const satisfies Record<string, Feature>;

/** Where a pruned project must not mention a feature any more (the rest is checked by its gates). */
const NO_TRACE_ROOTS = ['src/', 'test/', '.env.example'];

type Style = 'slash' | 'hash' | 'html';

const markersOf = (style: Style, name: string): { start: string; end: string } => {
  switch (style) {
    case 'slash':
      return { start: `// ${name}:start`, end: `// ${name}:end` };
    case 'hash':
      return { start: `# ${name}:start`, end: `# ${name}:end` };
    case 'html':
      return { start: `<!-- ${name}:start -->`, end: `<!-- ${name}:end -->` };
  }
};

/** Markdown only: a line ending with it is kept only with the feature (works inside code fences). */
const lineMarker = (name: string): string => `<!-- ${name} -->`;

/** Markdown only: a whole line `<!-- no-<name>: <text> -->` becomes `<text>` without the feature. */
const noFeatureLine = (name: string): RegExp => new RegExp(`^<!-- no-${name}: (.*) -->$`);

/** Files without an extension that take `#` comments. */
const HASH_FILES = new Set(['.env.example', '.gitignore', '.dockerignore', 'Dockerfile']);

const styleOf = (file: string): Style | undefined => {
  if (HASH_FILES.has(file.split('/').at(-1) ?? '')) return 'hash';
  switch (extname(file)) {
    case '.ts':
    case '.mts':
    case '.js':
    case '.mjs':
    case '.cjs':
      return 'slash';
    case '.yml':
    case '.yaml':
      return 'hash';
    // Not .mdx: an HTML comment is a syntax error in MDX.
    case '.md':
      return 'html';
    default:
      return undefined;
  }
};

/** Generated, installed or local folders: never scanned. */
const SKIPPED_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.astro', 'drizzle']);

export class FeatureMarkerError extends Error {}

/**
 * The content with the marker lines of `feature` removed (`keepFeature`) or with every region
 * removed, and the number of regions. Throws FeatureMarkerError for an unbalanced or nested marker.
 */
export const pruneRegions = (
  content: string,
  file: string,
  feature: Feature,
  keepFeature: boolean,
): { content: string; regions: number } => {
  const style = styleOf(file);
  if (style === undefined) return { content, regions: 0 };
  const { start, end } = markersOf(style, feature.name);
  const lineEnd = lineMarker(feature.name);
  const replacementLine = noFeatureLine(feature.name);
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const kept: string[] = [];
  let openedAt: number | undefined;
  let regions = 0;
  content.split(eol).forEach((line, index) => {
    const marker = line.trim();
    const replacement = style === 'html' ? replacementLine.exec(marker) : null;
    if (replacement) {
      regions += 1;
      if (!keepFeature) kept.push(`${/^\s*/.exec(line)?.[0] ?? ''}${replacement[1]}`);
      return;
    }
    if (style === 'html' && marker !== lineEnd && marker.endsWith(lineEnd)) {
      regions += 1;
      if (keepFeature) kept.push(line.trimEnd().slice(0, -lineEnd.length).trimEnd());
      return;
    }
    if (marker === start) {
      if (openedAt !== undefined) {
        throw new FeatureMarkerError(
          `${file}:${index + 1}: "${start}" inside the region opened at line ${openedAt}`,
        );
      }
      openedAt = index + 1;
      return;
    }
    if (marker === end) {
      if (openedAt === undefined) {
        throw new FeatureMarkerError(`${file}:${index + 1}: "${end}" without "${start}"`);
      }
      openedAt = undefined;
      regions += 1;
      return;
    }
    if (keepFeature || openedAt === undefined) kept.push(line);
  });
  if (openedAt !== undefined) {
    throw new FeatureMarkerError(`${file}:${openedAt}: "${start}" is never closed by "${end}"`);
  }
  return { content: kept.join(eol), regions };
};

/** `package.json` without the scripts and packages only `feature` needs, formatted like the original. */
export const withoutFeatureEntries = (packageJson: string, feature: Feature): string => {
  const parsed = JSON.parse(packageJson) as Partial<
    Record<'scripts' | 'dependencies' | 'devDependencies', Record<string, string>>
  >;
  for (const name of feature.scripts) delete parsed.scripts?.[name];
  for (const name of feature.dependencies ?? []) delete parsed.dependencies?.[name];
  for (const name of feature.devDependencies ?? []) delete parsed.devDependencies?.[name];
  return `${JSON.stringify(parsed, null, 2)}\n`;
};

/** What a package of `bun.lock` names as its own dependencies. */
const DEPENDENCY_SECTIONS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

type LockedDependencies = Partial<
  Record<(typeof DEPENDENCY_SECTIONS)[number], Record<string, string>>
>;

interface TextLockfile {
  workspaces: Record<string, LockedDependencies>;
  packages: Partial<Record<string, [string, string?, LockedDependencies?, ...unknown[]]>>;
}

const dependencyNames = (entry: LockedDependencies | undefined): string[] =>
  DEPENDENCY_SECTIONS.flatMap((section) => Object.keys(entry?.[section] ?? {}));

/**
 * `bun.lock` without the packages `removed` from the root workspace and every package that only they
 * needed, line by line like Bun writes it: `bun install --frozen-lockfile` of the pruned project then
 * accepts it without the network. Bun's text lockfile is JSON with trailing commas; a package whose
 * dependency is nested under it (`parent/child`) is resolved the way Bun does, nearest first.
 */
export const withoutLockedPackages = (lockfile: string, removed: readonly string[]): string => {
  if (removed.length === 0) return lockfile;
  const lock = JSON.parse(lockfile.replace(/,(\s*[}\]])/g, '$1')) as TextLockfile;
  const gone = new Set(removed);
  // `parent/child`, where a name may be `@scope/name`: the chain of packages a key is nested under.
  const chainOf = (key: string): string[] => key.match(/(?:@[^/]+\/)?[^/]+/g) ?? [];
  const resolveFrom = (from: string, name: string): string | undefined => {
    for (let chain = chainOf(from); chain.length > 0; chain = chain.slice(0, -1)) {
      const nested = `${chain.join('/')}/${name}`;
      if (nested in lock.packages) return nested;
    }
    return name in lock.packages ? name : undefined;
  };
  const reachable = new Set<string>();
  const visit = (key: string | undefined): void => {
    if (key === undefined || reachable.has(key)) return;
    reachable.add(key);
    for (const name of dependencyNames(lock.packages[key]?.[2])) visit(resolveFrom(key, name));
  };
  for (const [path, workspace] of Object.entries(lock.workspaces)) {
    for (const name of dependencyNames(workspace)) {
      if (path !== '' || !gone.has(name)) visit(resolveFrom('', name));
    }
  }
  let section: string | undefined;
  return lockfile
    .split('\n')
    .filter((line) => {
      const workspaceKey = /^ {6}"(\w+)": \{/.exec(line);
      if (workspaceKey) section = workspaceKey[1];
      const rootDependency = /^ {8}"([^"]+)": "/.exec(line);
      if (rootDependency && section !== undefined && gone.has(rootDependency[1])) return false;
      const lockedPackage = /^ {4}"([^"]+)": \[/.exec(line);
      return !lockedPackage || reachable.has(lockedPackage[1]);
    })
    .join('\n');
};

/**
 * Which features an initialized project kept, from `package.json` → `boilerplate.features`. A
 * project set up before D84 recorded `boilerplate.partner` (a boolean) instead: still read.
 * `undefined` for a package.json without `boilerplate` (the boilerplate itself).
 */
export const recordedFeatures = (packageJson: string): Record<string, boolean> | undefined => {
  const { boilerplate } = JSON.parse(packageJson) as {
    boilerplate?: { features?: Record<string, boolean> } & Record<string, unknown>;
  };
  if (boilerplate === undefined) return undefined;
  const features = { ...boilerplate.features };
  // Before D84 only the partner gateway could be pruned, recorded as a boolean of its own name.
  const legacy = FEATURES.partner.name;
  const recorded = boilerplate[legacy];
  if (!(legacy in features) && typeof recorded === 'boolean') features[legacy] = recorded;
  return features;
};

const markedFiles = (rootDir: string, dir = rootDir): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : markedFiles(rootDir, path);
    // Only the env template: the local env files hold secrets and are never read.
    if (entry.name.startsWith('.env') && entry.name !== '.env.example') return [];
    const file = relative(rootDir, path).replaceAll('\\', '/');
    return styleOf(file) === undefined ? [] : [file];
  });

export interface FeaturePlan {
  /** Files whose content changes, by path relative to the root. */
  edits: Map<string, string>;
  /** `only` paths to delete (only without the feature). */
  remove: string[];
  /** Marked regions found. */
  regions: number;
  /** Everything that stops setup before it writes: bad markers, missing files, feature traces. */
  problems: string[];
}

const isInNoTraceRoot = (file: string): boolean =>
  NO_TRACE_ROOTS.some((root) => (root.endsWith('/') ? file.startsWith(root) : file === root));

const pathsOf = ({ only, examples = [] }: Feature): readonly string[] => [...only, ...examples];

const isFeatureOnly = (file: string, feature: Feature): boolean =>
  pathsOf(feature).some((path) => file === path || file.startsWith(`${path}/`));

/**
 * What setup does to `feature`, computed in memory. `pending` holds contents an earlier setup step
 * already changed (read instead of the file). With the feature the plan only drops the markers; the
 * prune is still simulated so a missing marker fails both modes alike.
 */
export const planFeature = (
  rootDir: string,
  feature: Feature,
  keepFeature: boolean,
  pending: ReadonlyMap<string, string> = new Map(),
): FeaturePlan => {
  const plan: FeaturePlan = { edits: new Map(), remove: [], regions: 0, problems: [] };
  const read = (file: string): string =>
    pending.get(file) ?? readFileSync(resolve(rootDir, file), 'utf-8');
  const trace = new RegExp(feature.trace ?? feature.name, 'i');
  const traces: string[] = [];

  for (const file of markedFiles(rootDir)) {
    if (isFeatureOnly(file, feature)) continue;
    const content = read(file);
    try {
      const kept = pruneRegions(content, file, feature, true);
      const pruned = pruneRegions(content, file, feature, false);
      plan.regions += kept.regions;
      if (isInNoTraceRoot(file)) {
        pruned.content.split(/\r?\n/).forEach((line, index) => {
          if (trace.test(line)) {
            traces.push(
              `${file}:${index + 1}: ${feature.name} outside a marked region: ${line.trim()}`,
            );
          }
        });
      }
      const next = keepFeature ? kept.content : pruned.content;
      if (next !== content) plan.edits.set(file, next);
    } catch (error) {
      if (!(error instanceof FeatureMarkerError)) throw error;
      plan.problems.push(error.message);
    }
  }

  const present = pathsOf(feature).filter((path) => existsSync(resolve(rootDir, path)));
  const packageJson = read('package.json');
  if (recordedFeatures(packageJson) !== undefined) {
    // An initialized project (setup recorded its origin): the markers are gone and the feature,
    // when kept, is the project's own code.
    if (!keepFeature && present.length > 0) {
      plan.problems.push(
        `the ${feature.name} markers were removed by an earlier setup: remove the ${feature.label} by hand (docs/standards/project-setup.md)`,
      );
    }
    return { edits: new Map(), remove: [], regions: 0, problems: plan.problems };
  }
  if (plan.regions === 0) plan.problems.push(`no ${feature.name} markers found in the boilerplate`);
  plan.problems.push(...traces);
  for (const path of feature.only) {
    if (!present.includes(path)) plan.problems.push(`${path}: not found (${feature.name} only)`);
  }
  if (!keepFeature) {
    plan.remove.push(...present);
    plan.edits.set('package.json', withoutFeatureEntries(packageJson, feature));
    const packages = [...(feature.dependencies ?? []), ...(feature.devDependencies ?? [])];
    if (packages.length > 0 && existsSync(resolve(rootDir, 'bun.lock'))) {
      plan.edits.set('bun.lock', withoutLockedPackages(read('bun.lock'), packages));
    }
  }
  return plan;
};
