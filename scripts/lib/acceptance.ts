/**
 * The acceptance run of `bun run acceptance` (D37): for each chosen setup combination, a fresh
 * clone becomes a project (stage A), every scaffold variant is generated — three of them through
 * the real wizard, answered by the runner with keystrokes — and the gates pass (B), the project
 * runs against a real database and every new endpoint answers over HTTP (C), and the Docker images
 * build (D). Nobody has to type anything.
 *
 * The steps are data: `docs/standards/manual-acceptance.md` lists exactly their titles
 * (test/docs-sync.test.ts). Everything that touches the machine goes through `AcceptanceContext`
 * (scripts/acceptance.ts), so the order, the skips, the wizard answers and the HTTP checks are
 * unit-tested against a fake machine.
 */
import { createHmac, randomBytes } from 'node:crypto';
// partner:start
import { partnerSignatureHeaders } from '../../src/utils/partner-signature.util';
// partner:end
import type { ComboResult, StageResult, StepLabel, StepReporter } from './acceptance-progress';
import type { Prompter } from './prompter';
import { envFileOf, type Environment } from './with-env';

export type Stage = 'A' | 'B' | 'C' | 'D';

/** The setup choices a project can start from (`bun run setup`). */
export interface Combo {
  id: number;
  keepExamples: boolean;
  /** Setup keeps the partner gateway; false = `--no-partner` (answered No in the wizard). */
  setupKeepsPartner: boolean;
  /**
   * The project has the gateway when stage A ends: setup kept it, or `feature:enable partner`
   * brought it back.
   */
  partner: boolean;
  /** Setup keeps the file storage; false = `--no-files` (answered No in the wizard). */
  setupKeepsFiles: boolean;
  /** The project has the file storage when stage A ends, like `partner`. */
  files: boolean;
  label: string;
}

export const COMBOS: readonly Combo[] = [
  {
    id: 1,
    keepExamples: false,
    setupKeepsPartner: true,
    partner: true,
    setupKeepsFiles: true,
    files: true,
    label: 'new project: setup removes the examples (default)',
  },
  {
    id: 2,
    keepExamples: true,
    setupKeepsPartner: true,
    partner: true,
    setupKeepsFiles: true,
    files: true,
    label: 'setup --keep-examples: generators next to the examples',
  },
  {
    id: 3,
    keepExamples: false,
    setupKeepsPartner: false,
    partner: false,
    setupKeepsFiles: false,
    files: false,
    label: 'setup --no-partner --no-files: a project without the optional features',
  },
  {
    id: 4,
    keepExamples: false,
    setupKeepsPartner: false,
    partner: true,
    setupKeepsFiles: false,
    files: true,
    label: 'the same, then feature:enable partner and files',
  },
];

/** Why a `setup` option needs no combination of its own. */
export interface NoCombination {
  noCombination: string;
}

/**
 * Every option of `bun run setup` (`SETUP_USAGE`) and which combinations choose it (R91). An option
 * that changes what the project contains is chosen by at least one combination and left out by
 * another, so both its effect and its default run; one that changes no code says why it needs no
 * combination. A new option fails test until it is classified here (a value option names each
 * value: `'--preset lite'`).
 */
export const SETUP_OPTION_COVERAGE: Readonly<
  Record<string, ((combo: Combo) => boolean) | NoCombination>
> = {
  '--keep-examples': (combo) => combo.keepExamples,
  '--no-partner': (combo) => !combo.setupKeepsPartner,
  '--no-files': (combo) => !combo.setupKeepsFiles,
  '--title': { noCombination: 'only the README and portal heading (combination 2 passes one)' },
  '--description': { noCombination: 'only one line in package.json' },
  '--dry-run': { noCombination: 'changes nothing' },
};

export interface CommandResult {
  exitCode: number;
  output: string;
}

export interface HttpResult {
  status: number;
  json: { data?: Record<string, unknown> } & Record<string, unknown>;
  headers: Headers;
}

export interface RunOptions {
  /** `success` (default) fails the step on a non-zero exit, `failure` on a zero one. */
  expect?: 'success' | 'failure';
  /** Text piped to stdin (a password); without it stdin is empty and not a terminal. */
  stdin?: string;
}

export interface HttpOptions {
  token?: string;
  /** JSON-encoded unless `raw` is given. */
  body?: unknown;
  raw?: string;
  headers?: Record<string, string>;
}

/**
 * One answer to the wizard: the runner waits until `question` is on the screen, then answers —
 * moves to the option whose label starts with `select`, clears the field and types `text` + Enter
 * (a typed answer replaces a pre-filled one), presses Enter on the
 * pre-filled value, answers a yes / no question, or presses Ctrl+C.
 */
export type Turn = { question: string } & (
  { select: string } | { text: string } | { enter: true } | { confirm: boolean } | { cancel: true }
);

/** What the steps may do — implemented by scripts/acceptance.ts, faked in the tests. */
export interface AcceptanceContext {
  combo: Combo;
  /** Values steps hand to later steps (tokens, ids, secrets). */
  state: Map<string, string>;
  cloneRepository: () => Promise<void>;
  /** Runs a command in the project (`['bun', 'run', 'db:migrate']`). */
  run: (command: string[], options?: RunOptions) => Promise<CommandResult>;
  /** Runs the wizard and answers its questions in order, like a person at the keyboard. */
  converse: (
    command: string[],
    turns: readonly Turn[],
    options?: Pick<RunOptions, 'expect'>,
  ) => Promise<CommandResult>;
  /** A request to the project's server; `path` starts with `/api`. */
  http: (method: string, path: string, options?: HttpOptions) => Promise<HttpResult>;
  /** Why the database stage cannot run here (`--no-db`, PostgreSQL / Redis unreachable), or undefined. */
  databaseUnavailable: () => Promise<string | undefined>;
  createDatabase: () => Promise<void>;
  /** Stops the server, drops the database and deletes the Redis keys of this combination. */
  releaseDatabase: () => Promise<void>;
  /** (Re)starts the project's server and waits until readiness answers 200. */
  startServer: () => Promise<void>;
  /** A variable the developer would add to the env file (server and commands from now on). */
  setEnv: (name: string, value: string) => void;
  /** Does this file exist in the project? */
  exists: (path: string) => boolean;
  /** A file of the project, as text. */
  readFile: (path: string) => string;
  /** A hash of every file git sees in the project (tracked and untracked, ignored excluded). */
  fingerprint: () => Promise<string>;
  /**
   * Sets up a second clone of the commit under test with `setupArgs`, runs `then` there (the same
   * commands the project ran after its setup) and returns the files whose
   * content differs from the project's (or that only one of them has), apart from the files
   * `feature:enable` leaves alone.
   */
  differencesFromSetup: (
    setupArgs: readonly string[],
    then: readonly string[][],
  ) => Promise<string[]>;
  dockerUnavailable: () => Promise<string | undefined>;
  /** Builds an image from the project and registers its removal. */
  dockerBuild: (target?: string) => Promise<void>;
}

export interface AcceptanceStep {
  stage: Stage;
  title: string;
  /** Rough duration, for the estimate shown before the run. */
  minutes: number;
  run: (ctx: AcceptanceContext) => Promise<void>;
  /** A reason to skip the step on this machine, checked right before it runs. */
  skipWhen?: (ctx: AcceptanceContext) => Promise<string | undefined>;
}

export class StepFailure extends Error {
  constructor(
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`expected ${expected}, got ${actual}`);
  }
}

export const check = (condition: boolean, expected: string, actual: string): void => {
  if (!condition) throw new StepFailure(expected, actual);
};

const expectStatus = (result: HttpResult, status: number, what: string): void => {
  check(
    result.status === status,
    `${what} → ${String(status)}`,
    `${String(result.status)} ${JSON.stringify(result.json).slice(0, 300)}`,
  );
};

const idOf = (result: HttpResult, what: string): string => {
  const id = result.json.data?.id;
  check(
    typeof id === 'string',
    `${what} returns data.id`,
    JSON.stringify(result.json).slice(0, 300),
  );
  return id as string;
};

const expectOutput = (result: CommandResult, text: string, what: string): void => {
  check(result.output.includes(text), `${what} prints "${text}"`, result.output.slice(-600));
};

const expectFiles = (ctx: AcceptanceContext, paths: readonly string[], what: string): void => {
  const missing = paths.filter((path) => !ctx.exists(path));
  check(
    missing.length === 0,
    `${what} writes ${paths.join(', ')}`,
    `missing ${missing.join(', ')}`,
  );
};

const scaffold = (ctx: AcceptanceContext, args: string[]): Promise<CommandResult> =>
  ctx.run(['bun', 'scripts/scaffold.ts', ...args]);

const scaffoldRefused = (ctx: AcceptanceContext, args: string[]): Promise<CommandResult> =>
  ctx.run(['bun', 'scripts/scaffold.ts', ...args], { expect: 'failure' });

const token = (ctx: AcceptanceContext): string => ctx.state.get('token') ?? '';

// partner:start
/** A partner request signed per spec v1 with the credential created in stage C. */
const partnerRequest = (
  ctx: AcceptanceContext,
  method: string,
  path: string,
  body?: unknown,
): Promise<HttpResult> => {
  const raw = body === undefined ? '' : JSON.stringify(body);
  const headers = partnerSignatureHeaders({
    apiKey: ctx.state.get('partnerKey') ?? '',
    secret: ctx.state.get('partnerSecret') ?? '',
    method,
    url: path,
    body: raw,
    timestamp: String(Date.now()),
    nonce: randomBytes(16).toString('hex'),
  });
  return ctx.http(method, path, { raw: body === undefined ? undefined : raw, headers });
};

/** The scaffolded partner endpoint, signed: created, refused as a duplicate, refused unsigned. */
const partnerShipments = async (ctx: AcceptanceContext): Promise<void> => {
  const body = { partner_reference: 'REF-0001', description: 'Acceptance shipment' };
  expectStatus(
    await partnerRequest(ctx, 'POST', '/api/v1/partner/shipments', body),
    201,
    'signed partner POST',
  );
  expectStatus(
    await partnerRequest(ctx, 'POST', '/api/v1/partner/shipments', body),
    409,
    'the same partner reference again',
  );
  expectStatus(
    await ctx.http('POST', '/api/v1/partner/shipments', { body }),
    401,
    'unsigned partner POST',
  );
};
// partner:end

/** The placeholder signature scheme of a generated webhook verifier (references/webhook.md). */
const webhookSignature = (secret: string, timestamp: string, body: string): string =>
  `v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;

const PASSWORD_LETTERS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const strongPassword = (): string =>
  `Acc-${[...randomBytes(16)].map((byte) => PASSWORD_LETTERS[byte % PASSWORD_LETTERS.length]).join('')}-9`;

export const ADMIN_EMAIL = 'admin@example.com';
export const PROJECT_NAME = 'acceptance-demo';
/** Not the derived `Acceptance Demo`: proves that the title answer or --title is written. */
export const PROJECT_TITLE = 'Acceptance Demo API';

/** The partner gateway is (not) there: its module, and its command in `bun run help` (D40). */
const expectGateway = async (ctx: AcceptanceContext, present: boolean): Promise<void> => {
  const exists = ctx.exists('src/modules/partner-gateway');
  check(
    exists === present,
    `partner gateway ${present ? 'in the project' : 'removed'}`,
    exists ? 'exists' : 'is gone',
  );
  const listed = (await ctx.run(['bun', 'run', 'help'])).output.includes('partner:sign');
  check(
    listed === present,
    `bun run help ${present ? 'lists' : 'does not list'} partner:sign`,
    listed ? 'listed' : 'not listed',
  );
};

/** The file storage is (not) there: its code, its table and its settings. */
const expectFileStorage = (ctx: AcceptanceContext, present: boolean): void => {
  const found = {
    'src/core/files': ctx.exists('src/core/files/index.ts'),
    'the files table': ctx.exists('src/database/schema/domain/files.schema.ts'),
    'FILES_STORAGE in .env.example': ctx.readFile('.env.example').includes('FILES_STORAGE='),
  };
  const wrong = Object.entries(found).filter(([, there]) => there !== present);
  check(
    wrong.length === 0,
    `file storage ${present ? 'in the project' : 'removed'}`,
    `${wrong.map(([what]) => what).join(', ')} ${present ? 'missing' : 'still there'}`,
  );
};

const GATE_MINUTES = 1;
const gate = async (ctx: AcceptanceContext): Promise<void> => {
  await ctx.run(['bun', 'run', 'validate:full']);
  await ctx.run(['bun', 'run', 'build']);
};

const databaseStage = (ctx: AcceptanceContext): Promise<string | undefined> =>
  ctx.databaseUnavailable();

export const ACCEPTANCE_STEPS: readonly AcceptanceStep[] = [
  // --- A: a new project ------------------------------------------------------------------------
  {
    stage: 'A',
    title: 'Clone the commit under test into the work folder',
    minutes: 0.1,
    run: (ctx) => ctx.cloneRepository(),
  },
  {
    stage: 'A',
    title: 'bun install',
    minutes: 0.5,
    run: async (ctx) => {
      await ctx.run(['bun', 'install', '--frozen-lockfile']);
    },
  },
  {
    stage: 'A',
    title: 'bun run setup: the wizard (combinations 1, 3, 4) or flags (combination 2)',
    minutes: 0.1,
    run: async (ctx) => {
      const result = ctx.combo.keepExamples
        ? await ctx.run([
            'bun',
            'run',
            'setup',
            PROJECT_NAME,
            `--title=${PROJECT_TITLE}`,
            '--keep-examples',
          ])
        : await ctx.converse(
            ['bun', 'run', 'setup'],
            [
              { question: 'Project name', text: PROJECT_NAME },
              { question: 'Title (README heading', text: PROJECT_TITLE },
              { question: 'Description', enter: true },
              { question: 'Keep the example modules', confirm: false },
              {
                question: 'Accept calls from partner systems',
                confirm: ctx.combo.setupKeepsPartner,
              },
              ...(ctx.combo.setupKeepsPartner
                ? []
                : [{ question: 'Remove the partner gateway', confirm: true }]),
              { question: 'Store files', confirm: ctx.combo.setupKeepsFiles },
              ...(ctx.combo.setupKeepsFiles
                ? []
                : [{ question: 'Remove the file storage', confirm: true }]),
              { question: 'Apply these changes?', confirm: true },
            ],
          );
      expectOutput(result, 'Project initialization completed', 'setup');
      check(
        ctx.readFile('README.md').startsWith(`# ${PROJECT_TITLE}`),
        `README.md titled "${PROJECT_TITLE}"`,
        ctx.readFile('README.md').split('\n', 1)[0] ?? '',
      );
      const changelog = ctx.readFile('CHANGELOG.md');
      check(
        changelog.includes('Created from the boilerplate v') && !/^## \[\d/m.test(changelog),
        "CHANGELOG.md is the project's own (no boilerplate release entries)",
        changelog.match(/^## \[.*$/m)?.[0] ?? 'no version heading',
      );
      await expectGateway(ctx, ctx.combo.setupKeepsPartner);
      expectFileStorage(ctx, ctx.combo.setupKeepsFiles);
      for (const example of ['src/modules/orders', 'src/modules/user-posts']) {
        check(
          ctx.exists(example) === ctx.combo.keepExamples,
          `${example} ${ctx.combo.keepExamples ? 'kept' : 'removed'}`,
          ctx.exists(example) ? 'exists' : 'is gone',
        );
      }
    },
  },
  {
    stage: 'A',
    title: 'First commit of the project, through its own Git hooks',
    minutes: 0.3,
    // The gates below then see a project as its developers do: HEAD is the project, not the
    // boilerplate (a test that reads HEAD behaves differently there).
    run: async (ctx) => {
      await ctx.run(['git', 'add', '-A']);
      await ctx.run(['git', 'commit', '-m', 'chore(setup): set up the project']);
      const { output } = await ctx.run(['git', 'ls-files', 'docs/plans']);
      const plans = output.match(/^docs\/plans\/(?!README\.md$).+$/gm) ?? [];
      check(
        plans.length === 0,
        "no work plan of the boilerplate in the project's first commit (D111)",
        plans.join(', '),
      );
    },
  },
  {
    stage: 'A',
    title:
      'bun run feature:enable partner, then files (combination 4): both are back, as if setup had kept them',
    minutes: 0.6,
    skipWhen: ({ combo }) =>
      Promise.resolve(combo.partner && !combo.setupKeepsPartner ? undefined : 'combination 4 only'),
    run: async (ctx) => {
      // A project in use has modules of its own, in the same lists the gateway adds its lines to.
      const ownModule = ['bun', 'run', 'scaffold', 'module', 'parcels'];
      await ctx.run(ownModule);
      await ctx.run(['git', 'add', '-A']);
      await ctx.run(['git', 'commit', '-m', 'feat(parcels): add the parcels module']);
      const enable = ['bun', 'run', 'feature:enable', 'partner'];
      const before = await ctx.fingerprint();
      expectOutput(await ctx.run([...enable, '--dry-run']), 'Nothing was written', '--dry-run');
      check((await ctx.fingerprint()) === before, '--dry-run writes nothing', 'files changed');
      await ctx.run(enable);
      await expectGateway(ctx, true);
      // One feature at a time: the command refuses uncommitted changes.
      await ctx.run(['git', 'add', '-A']);
      await ctx.run(['git', 'commit', '-m', 'feat(partner): bring back the partner gateway']);
      await ctx.run(['bun', 'run', 'feature:enable', 'files']);
      expectFileStorage(ctx, true);
      // What their next steps ask the developer to run.
      await ctx.run(['bun', 'run', 'db:generate']);
      await ctx.run(['bun', 'run', 'openapi:update']);
      const differences = await ctx.differencesFromSetup(
        [PROJECT_NAME, `--title=${PROJECT_TITLE}`],
        [ownModule],
      );
      check(
        differences.length === 0,
        'the same files as a project whose setup kept both features',
        `different: ${differences.join(', ')}`,
      );
    },
  },
  {
    stage: 'A',
    title: 'Gates of the new project: validate:full + build',
    minutes: GATE_MINUTES,
    run: gate,
  },

  // --- B: generators ---------------------------------------------------------------------------
  {
    stage: 'B',
    title: 'Wizard (bun run scaffold): standalone module products',
    minutes: 0.15,
    run: async (ctx) => {
      await ctx.converse(
        ['bun', 'run', 'scaffold'],
        [
          { question: 'What do you want to scaffold?', select: 'Module — standalone' },
          { question: 'Module name', text: 'products' },
          { question: 'Singular of "products"', enter: true },
          { question: 'Write these files?', confirm: true },
        ],
      );
      expectFiles(ctx, ['src/modules/products/products.routes.ts'], 'the wizard');
    },
  },
  {
    stage: 'B',
    title: 'Flags: header-detail module invoices --detail=lines',
    minutes: 0.1,
    run: async (ctx) => {
      await scaffold(ctx, ['module', 'invoices', '--variant=header-detail', '--detail=lines']);
    },
  },
  {
    stage: 'B',
    title: 'Flags: record module audit-entries',
    minutes: 0.1,
    run: async (ctx) => {
      await scaffold(ctx, ['module', 'audit-entries', '--variant=record']);
    },
  },
  {
    stage: 'B',
    title: 'Wizard (bun run scaffold:module): dependent 1:N product-reviews',
    minutes: 0.15,
    run: async (ctx) => {
      await ctx.converse(
        ['bun', 'run', 'scaffold:module'],
        [
          { question: 'What do you want to scaffold?', select: 'Module — dependent 1:N' },
          { question: 'Parent module', select: 'products' },
          { question: 'Child (1:N) name', text: 'reviews' },
          { question: 'Singular of "reviews"', enter: true },
          { question: 'Write these files?', confirm: true },
        ],
      );
      expectFiles(
        ctx,
        ['src/modules/products/product-reviews/product-reviews.routes.ts'],
        'the wizard',
      );
    },
  },
  {
    stage: 'B',
    title: 'Flags: dependent 1:1 product-specs (--one)',
    minutes: 0.1,
    run: async (ctx) => {
      await scaffold(ctx, ['module', 'specs', '--parent=products', '--one']);
    },
  },
  {
    stage: 'B',
    title: 'Flags: partner endpoint shipments (refused without the gateway)',
    minutes: 0.1,
    run: async (ctx) => {
      // partner:start
      if (ctx.combo.partner) {
        await scaffold(ctx, ['partner', 'shipments']);
        return;
      }
      // partner:end
      expectOutput(
        await scaffoldRefused(ctx, ['partner', 'shipments']),
        'unknown kind',
        'scaffold partner without the gateway',
      );
    },
  },
  {
    stage: 'B',
    title: 'Wizard (bun run scaffold:webhook): refund-notifications from globex',
    minutes: 0.15,
    run: async (ctx) => {
      await ctx.converse(
        ['bun', 'run', 'scaffold:webhook'],
        [
          { question: 'Webhook module name', text: 'refund-notifications' },
          { question: 'Singular of "refund-notifications"', enter: true },
          { question: 'Vendor that sends the webhook', text: 'globex' },
          { question: 'Vendor name shown in errors', enter: true },
          { question: 'Write these files?', confirm: true },
        ],
      );
      expectFiles(
        ctx,
        ['src/integrations/globex/globex.webhook.ts', 'src/modules/refund-notifications'],
        'the wizard',
      );
      // The secret its next steps ask the developer to set (stage C signs with it).
      const secret = randomBytes(24).toString('hex');
      ctx.state.set('webhookSecret', secret);
      ctx.setEnv('GLOBEX_WEBHOOK_SECRET', secret);
    },
  },
  {
    stage: 'B',
    title: 'Flags (bun run scaffold:integration): outbound adapter acme-mail',
    minutes: 0.1,
    run: async (ctx) => {
      await ctx.run(['bun', 'run', 'scaffold:integration', 'acme-mail']);
      // The variables its next steps ask the developer to add.
      ctx.setEnv('ACME_MAIL_BASE_URL', 'http://127.0.0.1:1');
      ctx.setEnv('ACME_MAIL_CLIENT_ID', 'acceptance');
      ctx.setEnv('ACME_MAIL_CLIENT_SECRET', 'acceptance');
    },
  },
  {
    stage: 'B',
    title: 'Wizard: answering No, then Ctrl+C, writes nothing',
    minutes: 0.15,
    run: async (ctx) => {
      const before = await ctx.fingerprint();
      await ctx.converse(
        ['bun', 'run', 'scaffold:module'],
        [
          { question: 'What do you want to scaffold?', select: 'Module — standalone' },
          { question: 'Module name', text: 'drafts' },
          { question: 'Singular of "drafts"', enter: true },
          { question: 'Write these files?', confirm: false },
        ],
        { expect: 'failure' },
      );
      check((await ctx.fingerprint()) === before, 'answering No writes nothing', 'files changed');
      await ctx.converse(
        ['bun', 'run', 'scaffold'],
        [{ question: 'What do you want to scaffold?', cancel: true }],
        { expect: 'failure' },
      );
      check((await ctx.fingerprint()) === before, 'Ctrl+C writes nothing', 'files changed');
    },
  },
  {
    stage: 'B',
    title: 'Refusals: a taken name, a dependent parent, --dry-run, no terminal',
    minutes: 0.1,
    run: async (ctx) => {
      const before = await ctx.fingerprint();
      expectOutput(
        await scaffoldRefused(ctx, ['module', 'products']),
        'already',
        'a taken module name',
      );
      expectOutput(
        await scaffoldRefused(ctx, ['module', 'notes', '--parent=product-reviews']),
        'two levels at most',
        'a dependent as the parent',
      );
      expectOutput(
        await scaffold(ctx, ['module', 'drafts', '--dry-run']),
        '[dry run]',
        '--dry-run',
      );
      expectOutput(await scaffoldRefused(ctx, []), 'Usage', 'no arguments without a terminal');
      check((await ctx.fingerprint()) === before, 'no file changed', 'files changed');
    },
  },
  {
    stage: 'B',
    title: 'db:generate, then the API contract: check fails, update, check passes',
    minutes: 0.2,
    run: async (ctx) => {
      await ctx.run(['bun', 'run', 'db:generate']);
      await ctx.run(['bun', 'run', 'openapi:check'], { expect: 'failure' });
      await ctx.run(['bun', 'run', 'openapi:update']);
      await ctx.run(['bun', 'run', 'openapi:check']);
    },
  },
  {
    stage: 'B',
    title: 'Gates with every generated module: validate:full + build',
    minutes: GATE_MINUTES,
    run: gate,
  },

  // --- C: database and server ------------------------------------------------------------------
  {
    stage: 'C',
    title: 'Database: create, db:migrate, seed:admin',
    minutes: 0.1,
    skipWhen: databaseStage,
    run: async (ctx) => {
      await ctx.createDatabase();
      // Like a developer (D62): the .env.dev setup created; the runner's disposable database and
      // Redis are injected and win over the file's values.
      await ctx.run(['bun', 'run', 'env', 'dev', 'db:migrate']);
      const password = strongPassword();
      ctx.state.set('password', password);
      const seeded = await ctx.run(
        ['bun', 'run', 'env', 'dev', 'seed:admin', '--email', ADMIN_EMAIL],
        { stdin: `${password}\n` },
      );
      expectOutput(seeded, `Created admin ${ADMIN_EMAIL}`, 'seed:admin');
    },
  },
  {
    stage: 'C',
    title: 'Server: health, login, refresh, users, partner ping (with the gateway)',
    minutes: 0.1,
    skipWhen: databaseStage,
    run: async (ctx) => {
      await ctx.startServer();
      expectStatus(await ctx.http('GET', '/api/health'), 200, 'GET /api/health');
      const login = await ctx.http('POST', '/api/v1/auth/login', {
        body: { email: ADMIN_EMAIL, password: ctx.state.get('password') },
      });
      expectStatus(login, 200, 'login');
      const cookie = /refresh_token=[^;]+/.exec(login.headers.get('set-cookie') ?? '')?.at(0) ?? '';
      check(cookie !== '', 'login sets the refresh_token cookie', 'no refresh_token cookie');
      const refreshed = await ctx.http('POST', '/api/v1/auth/refresh', { headers: { cookie } });
      expectStatus(refreshed, 200, 'refresh with the cookie');
      const accessToken = refreshed.json.data?.access_token;
      check(typeof accessToken === 'string', 'refresh returns an access token', 'none');
      ctx.state.set('token', accessToken as string);
      expectStatus(
        await ctx.http('GET', '/api/v1/users', { token: token(ctx) }),
        200,
        'GET /users',
      );
      expectStatus(await ctx.http('GET', '/api/v1/users'), 401, 'GET /users without a token');
      if (ctx.combo.keepExamples) {
        expectStatus(
          await ctx.http('GET', '/api/v1/orders', { token: token(ctx) }),
          200,
          'GET /orders (a kept example)',
        );
      }

      // partner:start
      if (!ctx.combo.partner) return;
      const credential = await ctx.http('POST', '/api/v1/partner-credentials', {
        token: token(ctx),
        body: {
          partner_code: 'acceptance-partner',
          partner_name: 'Acceptance Partner',
          allowed_routes: ['/ping', '/shipments', '/shipments/*'],
        },
      });
      expectStatus(credential, 201, 'create a partner credential');
      ctx.state.set('partnerKey', String(credential.json.data?.api_key));
      ctx.state.set('partnerSecret', String(credential.json.data?.secret));
      expectStatus(await partnerRequest(ctx, 'GET', '/api/v1/partner/ping'), 200, 'signed ping');
      expectStatus(await ctx.http('GET', '/api/v1/partner/ping'), 401, 'unsigned ping');
      // partner:end
    },
  },
  {
    stage: 'C',
    title: 'HTTP: RBAC — a role checklist with a permission, given to a new user, who then gets in',
    minutes: 0.05,
    skipWhen: databaseStage,
    run: async (ctx) => {
      const admin = { token: token(ctx) };
      const role = await ctx.http('POST', '/api/v1/roles', {
        ...admin,
        body: { key: 'acceptance_readers', name: 'Acceptance readers' },
      });
      const roleId = idOf(role, 'create a role');
      const listed = await ctx.http('GET', '/api/v1/permissions?source=api&q=users.read', admin);
      expectStatus(listed, 200, 'list the API permissions');
      const usersRead = (
        listed.json.data as unknown as { id: string; key: string; endpoints: unknown[] }[]
      )
        .filter((entry) => entry.key === 'users.read')
        .at(0);
      check(
        usersRead !== undefined && usersRead.endpoints.length > 0,
        'users.read is listed with the endpoints it opens',
        JSON.stringify(listed.json.data).slice(0, 300),
      );
      // The checklist: every permission by group, then the role's whole set saved at once.
      const options = await ctx.http('GET', '/api/v1/permissions/options', admin);
      expectStatus(options, 200, 'read the permission checklist');
      const box = (
        options.json.data as unknown as { permissions: { key: string; grantable: boolean }[] }[]
      )
        .flatMap((group) => group.permissions)
        .find((entry) => entry.key === 'users.read');
      check(
        box?.grantable === true,
        'users.read is in the checklist, grantable by the admin',
        JSON.stringify(options.json.data).slice(0, 300),
      );
      const mapped = await ctx.http('PUT', `/api/v1/roles/${roleId}/permissions`, {
        ...admin,
        body: { permission_ids: [usersRead?.id ?? ''] },
      });
      expectStatus(mapped, 200, 'save the role checklist with users.read');
      check(
        JSON.stringify(mapped.json.data?.added).includes('"users.read"'),
        'the checklist answer lists users.read as added',
        JSON.stringify(mapped.json).slice(0, 300),
      );

      const password = strongPassword();
      const user = await ctx.http('POST', '/api/v1/users', {
        ...admin,
        body: { email: 'reader@example.com', full_name: 'Reader', password },
      });
      const userId = idOf(user, 'create a user');
      const login = await ctx.http('POST', '/api/v1/auth/login', {
        body: { email: 'reader@example.com', password },
      });
      expectStatus(login, 200, 'the new user logs in');
      const reader = { token: String(login.json.data?.access_token) };
      expectStatus(
        await ctx.http('GET', '/api/v1/users', reader),
        403,
        'GET /users without the role',
      );
      // The user's role checklist: the roles they hold (the default `user` among them) plus the new one.
      const roleOptions = await ctx.http('GET', '/api/v1/roles/options', admin);
      expectStatus(roleOptions, 200, 'read the role checklist');
      check(
        (roleOptions.json.data as unknown as { id: string; grantable: boolean }[]).some(
          (option) => option.id === roleId && option.grantable,
        ),
        'the new role is in the role checklist, grantable by the admin',
        JSON.stringify(roleOptions.json.data).slice(0, 300),
      );
      const held = await ctx.http('GET', `/api/v1/users/${userId}/roles`, admin);
      expectStatus(held, 200, 'read the roles of the user');
      const heldIds = (held.json.data as unknown as { id: string }[]).map(({ id }) => id);
      const given = await ctx.http('PUT', `/api/v1/users/${userId}/roles`, {
        ...admin,
        body: { role_ids: [...heldIds, roleId] },
      });
      expectStatus(given, 200, 'save the user role checklist with the new role');
      check(
        JSON.stringify(given.json.data?.removed) === '[]',
        'the roles the user held are kept',
        JSON.stringify(given.json).slice(0, 300),
      );
      expectStatus(
        await ctx.http('GET', '/api/v1/users', reader),
        200,
        'GET /users with the role, same token',
      );
      const mine = await ctx.http('GET', '/api/v1/me/permissions', reader);
      check(
        JSON.stringify(mine.json.data).includes('"users.read"'),
        'GET /me/permissions lists users.read',
        JSON.stringify(mine.json).slice(0, 300),
      );
    },
  },
  {
    stage: 'C',
    title: 'HTTP: products, invoices with lines, audit entries',
    minutes: 0.05,
    skipWhen: databaseStage,
    run: async (ctx) => {
      const product = await ctx.http('POST', '/api/v1/products', {
        token: token(ctx),
        body: { name: 'Acceptance product' },
      });
      expectStatus(product, 201, 'create a product');
      const productId = idOf(product, 'create a product');
      ctx.state.set('productId', productId);
      expectStatus(
        await ctx.http('GET', `/api/v1/products/${productId}`, { token: token(ctx) }),
        200,
        'read the product',
      );
      expectStatus(
        await ctx.http('POST', '/api/v1/products', { token: token(ctx), body: {} }),
        400,
        'create a product without a name',
      );
      expectStatus(await ctx.http('GET', '/api/v1/products'), 401, 'products without a token');

      const invoice = await ctx.http('POST', '/api/v1/invoices', {
        token: token(ctx),
        body: { code: 'INV-1' },
      });
      expectStatus(invoice, 201, 'create an invoice');
      expectStatus(
        await ctx.http('PUT', `/api/v1/invoices/${idOf(invoice, 'create an invoice')}/lines`, {
          token: token(ctx),
          body: { lines: [{ description: 'Line one', quantity: 2 }] },
        }),
        200,
        'save the invoice lines',
      );
      expectStatus(
        await ctx.http('POST', '/api/v1/invoices', { token: token(ctx), body: {} }),
        400,
        'create an invoice without a code',
      );

      expectStatus(
        await ctx.http('POST', '/api/v1/audit-entries', {
          token: token(ctx),
          body: { kind: 'login', detail: 'acceptance' },
        }),
        201,
        'append an audit entry',
      );
      expectStatus(
        await ctx.http('GET', '/api/v1/audit-entries?per_page=1000', { token: token(ctx) }),
        400,
        'audit entries with per_page above the maximum',
      );
    },
  },
  {
    stage: 'C',
    title: 'HTTP: a review and a spec under the product',
    minutes: 0.05,
    skipWhen: databaseStage,
    run: async (ctx) => {
      const productId = ctx.state.get('productId') ?? '';
      const review = await ctx.http('POST', `/api/v1/products/${productId}/reviews`, {
        token: token(ctx),
        body: { name: 'Great' },
      });
      expectStatus(review, 201, 'create a review under the product');
      expectStatus(
        await ctx.http('GET', `/api/v1/product-reviews/${idOf(review, 'create a review')}`, {
          token: token(ctx),
        }),
        200,
        'read the review on its own page',
      );
      expectStatus(
        await ctx.http('POST', `/api/v1/products/${productId}/reviews`, {
          token: token(ctx),
          body: {},
        }),
        400,
        'create a review without a name',
      );
      const spec = `/api/v1/products/${productId}/spec`;
      const saved = await ctx.http('PUT', spec, { token: token(ctx), body: { name: 'Spec' } });
      check(
        saved.status === 200 || saved.status === 201,
        `PUT ${spec} → 200 / 201`,
        String(saved.status),
      );
      expectStatus(await ctx.http('GET', spec, { token: token(ctx) }), 200, `GET ${spec}`);
      expectStatus(
        await ctx.http('PUT', spec, { token: token(ctx), body: {} }),
        400,
        `PUT ${spec} without a name`,
      );
    },
  },
  {
    stage: 'C',
    title: 'HTTP: signed partner shipments (with the gateway), signed globex webhook',
    minutes: 0.05,
    skipWhen: databaseStage,
    run: async (ctx) => {
      // partner:start
      if (ctx.combo.partner) {
        await partnerShipments(ctx);
      }
      // partner:end
      const secret = ctx.state.get('webhookSecret') ?? '';
      const raw = JSON.stringify({ id: 'evt_0001', type: 'refund.created', data: { amount: 1 } });
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signed = (signature: string): Record<string, string> => ({
        'content-type': 'application/json',
        'x-globex-timestamp': timestamp,
        'x-globex-signature': signature,
      });
      const good = signed(webhookSignature(secret, timestamp, raw));
      const first = await ctx.http('POST', '/api/webhooks/globex', { raw, headers: good });
      check(
        first.status >= 200 && first.status < 300,
        'a signed event → 2xx',
        String(first.status),
      );
      const again = await ctx.http('POST', '/api/webhooks/globex', { raw, headers: good });
      check(
        again.json.data?.duplicate === true,
        'the same event again → duplicate: true',
        JSON.stringify(again.json).slice(0, 300),
      );
      expectStatus(
        await ctx.http('POST', '/api/webhooks/globex', {
          raw,
          headers: signed(webhookSignature('not-the-secret', timestamp, raw)),
        }),
        401,
        'a forged signature',
      );
    },
  },
  {
    stage: 'C',
    title: 'test:int: the integration suite of the new project',
    minutes: 0.5,
    skipWhen: databaseStage,
    // Its own disposable database (the project's CI job `integration` runs the same suite).
    run: async (ctx) => {
      await ctx.run(['bun', 'run', 'env', 'dev', 'test:int']);
    },
  },
  {
    stage: 'C',
    title: 'Stop the server, drop the database and the Redis keys',
    minutes: 0.05,
    skipWhen: databaseStage,
    run: (ctx) => ctx.releaseDatabase(),
  },

  // --- D: images -------------------------------------------------------------------------------
  {
    stage: 'D',
    title: 'Docker: the production image',
    minutes: 0.5,
    skipWhen: (ctx) => ctx.dockerUnavailable(),
    run: (ctx) => ctx.dockerBuild(),
  },
  {
    stage: 'D',
    title: 'Docker: the tools image',
    minutes: 0.3,
    skipWhen: (ctx) => ctx.dockerUnavailable(),
    run: (ctx) => ctx.dockerBuild('tools'),
  },
];

// --- the menu, the plan and the run ---------------------------------------------------------------

export interface AcceptanceArgs {
  /** `--combo 1,2`; undefined = ask in the menu. */
  combos?: Combo[];
  /** `--jobs <n>`: combinations at once; undefined = ask in the menu, else `DEFAULT_JOBS`. */
  jobs?: number;
  /** `--ref <commit|tag>`, default HEAD. */
  ref: string;
  /** False with `--no-db`: stage C is skipped on purpose. */
  db: boolean;
  /** `--keep`: keep the work folder even when everything passed. */
  keep: boolean;
  /** `--plan`: show the steps and the estimate, run nothing. */
  plan: boolean;
  /** `--clean`: remove what earlier runs left (work folders, databases), run nothing. */
  clean: boolean;
}

export const ACCEPTANCE_USAGE = `Usage:
  bun run acceptance                         in a terminal: choose the environment and the combinations, confirm
  bun run acceptance --combo 1,2             no questions (1, 2, or a = all)
  bun run acceptance --combo 1 --plan        only show the steps and the estimate
  bun run acceptance --clean                 remove work folders and databases of earlier runs
  Stage C needs PostgreSQL and Redis: bun run env dev acceptance … (the menu asks for it otherwise)

Options:
  --jobs <n>           combinations at once (default 4; 1 = one after another)
  --ref <commit|tag>   what is tested (default HEAD: the last commit, not the working tree)
  --no-db              skip stage C (database, server, HTTP)
  --keep               keep the work folder even when everything passed`;

/** `1,2` / `a`: the combinations, or an error naming the valid ones. */
export const parseCombos = (text: string): Combo[] => {
  const wanted = text.trim().toLowerCase();
  if (wanted === 'a') return [...COMBOS];
  const ids = wanted.split(/[\s,]+/).filter(Boolean);
  const found = ids.map((id) => COMBOS.find((combo) => String(combo.id) === id));
  const combos = found.filter((combo): combo is Combo => combo !== undefined);
  if (ids.length === 0 || combos.length !== found.length) {
    throw new Error(
      `unknown combination "${text}": choose ${COMBOS.map((combo) => String(combo.id)).join(', ')} or a`,
    );
  }
  return [...new Set(combos)];
};

/** Each combination needs about 1.6 GB; four at once were measured without a failure (2026-12-23). */
export const DEFAULT_JOBS = 4;

/** `--jobs`: 1 up to the number of combinations. */
export const parseJobs = (text: string): number => {
  const jobs = Number(text);
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > COMBOS.length) {
    throw new Error(
      `--jobs must be a whole number from 1 to ${String(COMBOS.length)}, got ${text}`,
    );
  }
  return jobs;
};

export const parseAcceptanceArgs = (argv: readonly string[]): AcceptanceArgs => {
  const args: AcceptanceArgs = { ref: 'HEAD', db: true, keep: false, plan: false, clean: false };
  const rest = [...argv];
  const valueOf = (flag: string): string => {
    const value = rest.shift();
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`${flag} needs a value\n${ACCEPTANCE_USAGE}`);
    }
    return value;
  };
  for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) {
    if (arg === '--combo') args.combos = parseCombos(valueOf(arg));
    else if (arg === '--jobs') args.jobs = parseJobs(valueOf(arg));
    else if (arg === '--ref') args.ref = valueOf(arg);
    else if (arg === '--no-db') args.db = false;
    else if (arg === '--keep') args.keep = true;
    else if (arg === '--plan') args.plan = true;
    else if (arg === '--clean') args.clean = true;
    else throw new Error(`unknown argument ${arg}\n${ACCEPTANCE_USAGE}`);
  }
  return args;
};

/** `~12m`, rounded up to whole minutes. */
export const formatMinutes = (minutes: number): string => `~${String(Math.ceil(minutes))}m`;

const minutesOf = (steps: readonly AcceptanceStep[]): number =>
  steps.reduce((sum, step) => sum + step.minutes, 0);

/** Combinations side by side slow each other down: measured 1.15 times for two, 1.37 for four. */
const SLOWDOWN_PER_JOB = 0.125;

/** The estimate of a run: the rounds it takes, each slowed down by what runs next to it. */
export const estimateOf = (
  combos: number,
  steps: readonly AcceptanceStep[],
  jobs: number,
): number => {
  const together = Math.min(jobs, combos);
  return minutesOf(steps) * Math.ceil(combos / together) * (1 + (together - 1) * SLOWDOWN_PER_JOB);
};

const STAGES: Record<Stage, string> = {
  A: 'new project: clone, bun install, setup, first commit, feature:enable (combination 4), gates',
  B: 'generators: 8 variants (3 through the wizard, answered by the runner), refusals, contract, gates',
  C: 'database + server: migrate, seed, every new endpoint over HTTP (skipped without PostgreSQL / Redis, or --no-db)',
  D: 'Docker images (skipped when Docker is not running)',
};

/** What each stage does: the first note of the menu. */
export const stagesText = (): string =>
  [
    'Each combination runs in a work folder next to this repository, stage by stage:',
    ...Object.entries(STAGES).map(([stage, text]) => `${stage}  ${text}`),
  ].join('\n');

/** A stage that depends on this machine runs (`runs`: with what) or is skipped (`skipped`: why). */
export type StageReadiness = { runs: string } | { skipped: string };

export const readinessText = (readiness: Partial<Record<Stage, StageReadiness>>): string =>
  Object.entries(readiness)
    .map(
      ([stage, state]) => `${stage}  ${'runs' in state ? state.runs : `skipped: ${state.skipped}`}`,
    )
    .join('\n');

/**
 * The menu (only in a terminal; `--combo` skips it): the stages, what this machine can run, then
 * the combinations to tick — all of them at first, as a release needs.
 */
export const askCombos = async (
  prompter: Prompter,
  steps: readonly AcceptanceStep[],
  readiness: Partial<Record<Stage, StageReadiness>>,
): Promise<Combo[]> => {
  prompter.note(stagesText(), 'Stages');
  prompter.note(readinessText(readiness), 'This machine');
  const ids = await prompter.multiselect(
    'Combinations to run (Space toggles, Enter starts the plan)',
    COMBOS.map((combo) => ({
      value: String(combo.id),
      label: combo.label,
      hint: formatMinutes(minutesOf(steps)),
    })),
    COMBOS.map((combo) => String(combo.id)),
  );
  return parseCombos(ids.join(','));
};

/**
 * How many combinations run at once (the menu, without `--jobs`): the most first, as it is the
 * fastest. Nothing to ask for a single combination.
 */
export const askJobs = async (
  prompter: Prompter,
  combos: readonly Combo[],
  steps: readonly AcceptanceStep[],
): Promise<number> => {
  const most = Math.min(DEFAULT_JOBS, combos.length);
  if (most <= 1) return 1;
  const choices = Array.from({ length: most }, (_, index) => most - index);
  const chosen = await prompter.select(
    'How many combinations at once?',
    choices.map((jobs) => ({
      value: String(jobs),
      label: jobs === 1 ? '1 (one after another)' : String(jobs),
      hint: `${formatMinutes(estimateOf(combos.length, steps, jobs))}, about ${(jobs * 1.6).toFixed(1)} GB of memory`,
    })),
  );
  return Number(chosen);
};

/** What the menu offers for stage C: development settings only, never stg / demo / prod. */
const SERVICE_ENVIRONMENTS = ['dev', 'test'] as const satisfies readonly Environment[];
export type ServiceEnvironment = (typeof SERVICE_ENVIRONMENTS)[number];

/**
 * Whether the menu asks for an environment: a run without `--combo` that wants stage C but has no
 * PostgreSQL configured (`bun run acceptance` instead of `bun run env dev acceptance`).
 */
export const needsEnvironment = (
  args: AcceptanceArgs,
  env: Readonly<Record<string, string | undefined>>,
): boolean =>
  args.combos === undefined &&
  args.db &&
  [env.TEST_DATABASE_URL, env.DATABASE_URL].every((url) => (url ?? '').trim() === '');

/**
 * Asks which environment provides PostgreSQL and Redis: asked, never assumed, as every local
 * command names its environment (D62). Offers only those whose file exists; `undefined` = none
 * (chosen, or no file to offer): the run goes on without stage C.
 */
export const askEnvironment = async (
  prompter: Prompter,
  fileExists: (path: string) => boolean,
): Promise<ServiceEnvironment | undefined> => {
  const available = SERVICE_ENVIRONMENTS.filter((name) => fileExists(envFileOf(name)));
  if (available.length === 0) return undefined;
  const chosen = await prompter.select<ServiceEnvironment | 'none'>(
    'Which environment provides PostgreSQL and Redis (stage C)?',
    [
      ...available.map((name) => ({ value: name, label: name, hint: envFileOf(name) })),
      { value: 'none', label: 'none', hint: 'skip stage C: no database, server or HTTP' },
    ],
  );
  return chosen === 'none' ? undefined : chosen;
};

/** The steps of each chosen combination and the total estimate (`--plan`, and before a run). */
export const planText = (
  combos: readonly Combo[],
  steps: readonly AcceptanceStep[],
  ref: string,
  jobs = 1,
): string => {
  const together = Math.min(jobs, combos.length);
  const width = String(steps.length).length;
  const blocks = combos.map((combo) =>
    [
      `Combination ${String(combo.id)} — ${combo.label}  (${formatMinutes(minutesOf(steps))})`,
      ...steps.map(
        (step, index) =>
          `  [${String(index + 1).padStart(width)}/${String(steps.length)}] ${step.stage}  ${step.title}`,
      ),
    ].join('\n'),
  );
  return [
    `Testing ${ref}`,
    ...blocks,
    `Estimated total: ${formatMinutes(estimateOf(combos.length, steps, jobs))}${together > 1 ? `, ${String(together)} at once` : ''}`,
  ].join('\n\n');
};

/**
 * The plan on a terminal, before a run: what is tested and how long it takes. The steps are the
 * same for every combination, so only `--plan` (and a run without a terminal) lists them.
 */
export const planSummary = (
  combos: readonly Combo[],
  steps: readonly AcceptanceStep[],
  ref: string,
  jobs: number,
): string => {
  const perStage = Object.keys(STAGES).map((stage) => {
    const count = steps.filter((step) => step.stage === stage).length;
    return `${stage} ${String(count)}`;
  });
  const together = Math.min(jobs, combos.length);
  return [
    `Testing ${ref}`,
    '',
    ...combos.map((combo) => `${String(combo.id)}  ${combo.label}`),
    '',
    `${String(steps.length)} steps each (${perStage.join(' · ')}); --plan lists them`,
    `Estimated total: ${formatMinutes(estimateOf(combos.length, steps, jobs))}${together > 1 ? `, ${String(together)} at once` : ''}`,
  ].join('\n');
};

export interface StepLog {
  /** Where the output of the step at this position goes; returns the file. */
  open: (index: number, step: AcceptanceStep) => string;
  /** The last lines of that file, for the screen when the step fails. */
  tail: (file: string) => string;
}

const describeError = (error: unknown): string => {
  if (error instanceof StepFailure) {
    return `    expected: ${error.expected}\n    actual:   ${error.actual.split('\n').join('\n              ')}`;
  }
  return `    ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
};

type StageStatus = StageResult['status'];

/** A stage is failed when one step failed, ok when one passed, skipped otherwise. */
const merge = (before: StageStatus | undefined, now: StageStatus): StageStatus => {
  if (before === 'failed' || now === 'failed') return 'failed';
  return before === 'ok' || now === 'ok' ? 'ok' : 'skipped';
};

/**
 * Runs the steps of one combination in order. A failure stops the combination (its remaining steps
 * are shown as skipped); `ctx.releaseDatabase` always runs last, so the server, the database and
 * the Redis keys never outlive the combination. A cleanup that fails (PostgreSQL went away) fails
 * this combination only: thrown, it would end the run without its table while the others go on.
 */
export const runCombo = async (
  steps: readonly AcceptanceStep[],
  ctx: AcceptanceContext,
  reporter: StepReporter,
  log: StepLog,
): Promise<ComboResult> => {
  const result: ComboResult = { label: `${String(ctx.combo.id)} — ${ctx.combo.label}`, stages: {} };
  const label = (index: number, step: AcceptanceStep): StepLabel => ({
    index: index + 1,
    total: steps.length,
    stage: step.stage,
    title: step.title,
  });
  const add = (step: AcceptanceStep, status: StageStatus, ms: number, reason?: string): void => {
    const stage = result.stages[step.stage];
    const merged = merge(stage?.status, status);
    result.stages[step.stage] = {
      status: merged,
      ms: (stage?.ms ?? 0) + ms,
      ...(merged === 'skipped' ? { reason: stage?.reason ?? reason } : {}),
    };
  };
  let lastLog: string | undefined;
  reporter.start();
  try {
    for (const [index, step] of steps.entries()) {
      if (result.failedStep !== undefined) {
        reporter.skipped(label(index, step), 'an earlier step failed');
        continue;
      }
      const reason = await step.skipWhen?.(ctx);
      if (reason !== undefined) {
        reporter.skipped(label(index, step), reason);
        add(step, 'skipped', 0, reason);
        continue;
      }
      const file = log.open(index, step);
      lastLog = file;
      reporter.begin(label(index, step));
      try {
        await step.run(ctx);
        add(step, 'ok', reporter.end('ok'));
      } catch (error) {
        add(step, 'failed', reporter.end('failed'));
        result.failedStep = step.title;
        result.logFile = file;
        reporter.line(`${describeError(error)}\n${log.tail(file)}\n    full log: ${file}`);
      }
    }
  } finally {
    await ctx.releaseDatabase().catch((error: unknown) => {
      reporter.line(
        `Combination ${String(ctx.combo.id)}: cleanup failed; run bun run env dev acceptance --clean\n${describeError(error)}\n    full log: ${lastLog ?? 'none'}`,
      );
      // The step that failed first says more than the cleanup after it.
      if (result.failedStep !== undefined) return;
      result.failedStep = 'Cleanup after the last step';
      result.logFile = lastLog;
    });
  }
  return result;
};

/**
 * Runs `work` on every item, at most `jobs` at once; the results are in the order of the items.
 * After `stopped()` turns true (Ctrl+C) nothing new starts.
 */
export const runPool = async <T, R>(
  items: readonly T[],
  jobs: number,
  work: (item: T) => Promise<R>,
  stopped: () => boolean = () => false,
): Promise<R[]> => {
  const results = new Map<number, R>();
  const queue = [...items.entries()];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next !== undefined && !stopped(); next = queue.shift()) {
      const [index, item] = next;
      results.set(index, await work(item));
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, worker));
  return [...results].sort(([a], [b]) => a - b).map(([, result]) => result);
};

/** Lets one task at a time through, in the order they came; a failed one does not block the next. */
export const oneAtATime = (): (<T>(task: () => Promise<T>) => Promise<T>) => {
  let last: Promise<unknown> = Promise.resolve();
  return (task) => {
    const result = last.then(task);
    last = result.catch(() => undefined);
    return result;
  };
};

/**
 * A call while `task` runs joins that run, so no caller goes on before it is done; a later call runs
 * it again. The cleanup needs it: Ctrl+C can come while the combination is already cleaning up, and
 * the process must not exit in the middle of it.
 */
export const sharedRun = (task: () => Promise<void>): (() => Promise<void>) => {
  let running: Promise<void> | undefined;
  return () => {
    running ??= task().finally(() => {
      running = undefined;
    });
    return running;
  };
};

/** Calls every release even when one fails, then reports the failures together. */
export const releaseAll = async (releases: Iterable<() => Promise<void>>): Promise<void> => {
  const outcomes = await Promise.allSettled([...releases].map((release) => release()));
  const failures = outcomes.flatMap((outcome) =>
    outcome.status === 'rejected' ? [String(outcome.reason)] : [],
  );
  if (failures.length > 0) throw new Error(failures.join('; '));
};

/**
 * Ctrl+C during a run: release what the running combinations hold (server, database and Redis
 * keys), say so — also when that cleanup fails — keep the work folder, and exit 130.
 */
export const interruptRun = async ({
  release,
  say,
  exit,
}: {
  release: (() => Promise<void>) | undefined;
  say: (text: string) => void;
  exit: (code: number) => void;
}): Promise<void> => {
  say('\nInterrupted: stopping the servers and dropping the databases of what was running...');
  try {
    await release?.();
  } catch (error) {
    say(`Cleanup failed (${String(error)}); run bun run env dev acceptance --clean.`);
  }
  say('Work folder kept (bun run acceptance --clean removes it).');
  exit(130);
};

// --- the wizard driver ----------------------------------------------------------------------------

/** Colours and cursor moves (ESC [ … final byte); built from the code, as a literal needs ESC. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, 'g');

/** The screen text without colours and cursor moves. */
export const plainText = (text: string): string => text.replace(ANSI, '');

/**
 * The environment of a wizard the runner answers: the two switches that let a program answer
 * scaffold and setup through a pipe, and a `TERM` that makes clack draw its Unicode symbols on
 * every platform — on Windows it decides from the parent terminal (Windows Terminal, VS Code,
 * Git Bash) and falls back to ASCII (`>` for `●`) in a plain PowerShell or cmd window.
 */
export const WIZARD_ENV = {
  SCAFFOLD_WIZARD_STDIN: '1',
  SETUP_WIZARD_STDIN: '1',
  TERM: 'xterm-256color',
} as const;

/** The label of the option the cursor is on in the last frame of a select prompt (`● label`). */
export const activeOption = (screen: string): string | undefined => {
  const lines = plainText(screen).split(/\r?\n|\r/);
  for (const line of lines.reverse()) {
    const option = /●\s+(.+?)\s*$/.exec(line)?.at(1);
    if (option !== undefined) return option;
  }
  return undefined;
};

export const KEYS = {
  down: '\u001b[B',
  enter: '\r',
  ctrlC: '\u0003',
  /** Typing after a pre-filled answer appends to it: a typed answer first clears the field. */
  clear: '\u007f'.repeat(80),
} as const;

/** The keys of an answer that needs no look at the screen (everything but `select`). */
export const keysOf = (turn: Turn): string => {
  if ('text' in turn) return `${KEYS.clear}${turn.text}${KEYS.enter}`;
  if ('confirm' in turn) return `${turn.confirm ? 'y' : 'n'}${KEYS.enter}`;
  if ('cancel' in turn) return KEYS.ctrlC;
  return KEYS.enter;
};
