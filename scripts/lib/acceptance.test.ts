import { describe, expect, it } from 'bun:test';
import { createHmac } from 'node:crypto';
import {
  ACCEPTANCE_STEPS,
  activeOption,
  ADMIN_EMAIL,
  askCombos,
  askEnvironment,
  askJobs,
  COMBOS,
  keysOf,
  KEYS,
  needsEnvironment,
  oneAtATime,
  parseAcceptanceArgs,
  parseCombos,
  plainText,
  planSummary,
  planText,
  PROJECT_TITLE,
  readinessText,
  releaseAll,
  runCombo,
  runPool,
  SETUP_OPTION_COVERAGE,
  sharedRun,
  StepFailure,
  type AcceptanceContext,
  type AcceptanceStep,
  interruptRun,
  WIZARD_ENV,
  type Combo,
  type HttpResult,
  type Turn,
} from './acceptance';
import type { ComboResult, StepLabel } from './acceptance-progress';
import { projectChangelog } from './project-changelog';
import { ENTER, scriptedPrompter } from './scripted-prompter';
import { SETUP_USAGE } from './setup-wizard';
import { ENVIRONMENTS, envFileOf } from './with-env';

const [NEW_PROJECT, KEEP_EXAMPLES, NO_FEATURES, ENABLE_FEATURES] = COMBOS as [
  Combo,
  Combo,
  Combo,
  Combo,
];

/** Every setup option is classified, and each one that shapes the project is run both ways. */
describe('setup options and combinations (R91)', () => {
  it('classifies every option of bun run setup, and nothing else', () => {
    const options = new Set(SETUP_USAGE.match(/--[a-z][a-z-]*/g));
    const classified = new Set(Object.keys(SETUP_OPTION_COVERAGE).map((key) => key.split(' ')[0]));
    expect([...classified].sort()).toEqual([...options].sort());
  });

  it('a combination chooses each option that changes the project, and another leaves it out', () => {
    const gaps = Object.entries(SETUP_OPTION_COVERAGE).flatMap(([option, chosen]) => {
      if (typeof chosen !== 'function') return [];
      if (!COMBOS.some(chosen)) return [`${option}: no combination chooses it`];
      if (COMBOS.every(chosen))
        return [`${option}: every combination chooses it (its default never runs)`];
      return [];
    });
    expect(gaps).toEqual([]);
  });
});

describe('arguments', () => {
  it('defaults: menu, HEAD, stage C on', () => {
    expect(parseAcceptanceArgs([])).toEqual({
      ref: 'HEAD',
      db: true,
      keep: false,
      plan: false,
      clean: false,
    });
  });

  it('reads every option', () => {
    expect(
      parseAcceptanceArgs(['--combo', '2,1', '--ref', 'v1.0.0', '--no-db', '--keep', '--plan']),
    ).toEqual({
      combos: [KEEP_EXAMPLES, NEW_PROJECT],
      ref: 'v1.0.0',
      db: false,
      keep: true,
      plan: true,
      clean: false,
    });
    expect(parseAcceptanceArgs(['--clean']).clean).toBe(true);
  });

  it('rejects an unknown argument, a missing value and an unknown combination', () => {
    expect(() => parseAcceptanceArgs(['--fast'])).toThrow('unknown argument --fast');
    expect(() => parseAcceptanceArgs(['--ref'])).toThrow('--ref needs a value');
    expect(() => parseAcceptanceArgs(['--combo', '--keep'])).toThrow('--combo needs a value');
    expect(() => parseCombos('5')).toThrow('choose 1, 2, 3, 4 or a');
    expect(() => parseCombos(' ')).toThrow('unknown combination');
  });

  it('a = every combination, duplicates once', () => {
    expect(parseCombos('a')).toEqual([...COMBOS]);
    expect(parseCombos('1, 1')).toEqual([NEW_PROJECT]);
  });
});

describe('menu and plan', () => {
  it('the menu explains the stages, what this machine runs, and offers every combination ticked', async () => {
    const session = scriptedPrompter(['3', '1']);
    const combos = await askCombos(session.prompter, ACCEPTANCE_STEPS, {
      C: { runs: 'PostgreSQL localhost:5432 (DATABASE_URL)' },
      D: { skipped: 'Docker is not running' },
    });
    expect(combos).toEqual([NO_FEATURES, NEW_PROJECT]);
    expect(session.shown.at(0)).toContain('B  generators: 8 variants (3 through the wizard');
    expect(session.shown.at(1)).toBe(
      'note: This machine: C  PostgreSQL localhost:5432 (DATABASE_URL)\nD  skipped: Docker is not running',
    );
    expect(session.offered).toEqual([['1', '2', '3', '4']]);
    // Enter keeps the first ticks: every combination, as a release needs.
    expect(await askCombos(scriptedPrompter(ENTER).prompter, ACCEPTANCE_STEPS, {})).toEqual([
      ...COMBOS,
    ]);
  });

  it('readiness lists only the stages it was given', () => {
    expect(readinessText({ D: { runs: 'Docker is running' } })).toBe('D  Docker is running');
  });

  it('the plan numbers every step per combination and sums the estimate', () => {
    const plan = planText([NEW_PROJECT, KEEP_EXAMPLES], ACCEPTANCE_STEPS, 'HEAD');
    const total = ACCEPTANCE_STEPS.length;
    expect(plan).toContain(`  [ 1/${String(total)}] A  Clone the commit under test`);
    expect(plan).toContain('Combination 2 — setup --keep-examples');
    expect(plan).toMatch(/Estimated total: ~\d+m$/);
  });

  it('planSummary names the combinations once and counts the steps instead of listing them', () => {
    const plan = planSummary(COMBOS, ACCEPTANCE_STEPS, 'HEAD', 4);
    for (const { id, label } of COMBOS) expect(plan).toContain(`${String(id)}  ${label}`);
    expect(plan).toContain(`${String(ACCEPTANCE_STEPS.length)} steps each (A `);
    expect(plan).not.toContain(ACCEPTANCE_STEPS[0]?.title ?? '');
    expect(plan).toMatch(/Estimated total: ~\d+m, 4 at once$/);
    expect(planSummary([NEW_PROJECT], ACCEPTANCE_STEPS, 'HEAD', 4)).toMatch(/~\d+m$/);
  });
});

describe('the environment of stage C', () => {
  it('is asked in the menu when no PostgreSQL is configured', () => {
    expect(needsEnvironment(parseAcceptanceArgs([]), {})).toBe(true);
    expect(needsEnvironment(parseAcceptanceArgs(['--keep']), { DATABASE_URL: ' ' })).toBe(true);
  });

  it('is not asked when it is known, not wanted, or nobody is there to answer (--combo)', () => {
    const url = 'postgresql://localhost:5432/app';
    expect(needsEnvironment(parseAcceptanceArgs([]), { DATABASE_URL: url })).toBe(false);
    expect(needsEnvironment(parseAcceptanceArgs([]), { TEST_DATABASE_URL: url })).toBe(false);
    expect(needsEnvironment(parseAcceptanceArgs(['--no-db']), {})).toBe(false);
    expect(needsEnvironment(parseAcceptanceArgs(['--combo', 'a']), {})).toBe(false);
  });

  it('offers dev first, then test and none — never stg, demo or prod', async () => {
    const session = scriptedPrompter('dev');
    expect(await askEnvironment(session.prompter, () => true)).toBe('dev');
    expect(session.offered).toEqual([['dev', 'test', 'none']]);
    expect(ENVIRONMENTS).toContain('prod');
  });

  it('offers only an environment whose file exists; none goes on without stage C', async () => {
    const session = scriptedPrompter('none');
    const onlyTest = (path: string): boolean => path === envFileOf('test');
    expect(await askEnvironment(session.prompter, onlyTest)).toBeUndefined();
    expect(session.offered).toEqual([['test', 'none']]);
  });

  it('asks nothing when there is no file to offer', async () => {
    const session = scriptedPrompter();
    expect(await askEnvironment(session.prompter, () => false)).toBeUndefined();
    expect(session.asked).toEqual([]);
  });
});

describe('several combinations at once (--jobs)', () => {
  it('--jobs takes 1 to 4, and is left open when not given', () => {
    expect(parseAcceptanceArgs(['--jobs', '2']).jobs).toBe(2);
    expect(parseAcceptanceArgs([]).jobs).toBeUndefined();
    for (const wrong of ['0', '5', '1.5', 'x']) {
      expect(() => parseAcceptanceArgs(['--jobs', wrong])).toThrow('--jobs must be');
    }
  });

  it('the menu offers up to the number of combinations, the most first; one asks nothing', async () => {
    const all = scriptedPrompter('2');
    expect(await askJobs(all.prompter, COMBOS, ACCEPTANCE_STEPS)).toBe(2);
    expect(all.offered).toEqual([['4', '3', '2', '1']]);
    const two = scriptedPrompter('2');
    expect(await askJobs(two.prompter, COMBOS.slice(0, 2), ACCEPTANCE_STEPS)).toBe(2);
    const one = scriptedPrompter();
    expect(await askJobs(one.prompter, COMBOS.slice(0, 1), ACCEPTANCE_STEPS)).toBe(1);
    expect(one.asked).toEqual([]);
  });

  it('the plan estimates less time side by side and says how many run', () => {
    const total = (jobs: number): string =>
      planText(COMBOS, ACCEPTANCE_STEPS, 'HEAD', jobs).split('\n').at(-1) ?? '';
    const minutes = (jobs: number): number => Number(/~(\d+)m/.exec(total(jobs))?.at(1));
    expect(total(4)).toEndWith(', 4 at once');
    expect(minutes(4)).toBeLessThan(minutes(2));
    expect(minutes(2)).toBeLessThan(minutes(1));
  });

  it('runs at most that many at once and keeps the order of the results', async () => {
    let active = 0;
    let most = 0;
    const work = async (item: number): Promise<number> => {
      active += 1;
      most = Math.max(most, active);
      await Bun.sleep(item);
      active -= 1;
      return item;
    };
    expect(await runPool([20, 1, 10, 1], 2, work)).toEqual([20, 1, 10, 1]);
    expect(most).toBe(2);
  });

  it('starts nothing new once stopped', async () => {
    const seen: number[] = [];
    const work = (item: number): Promise<number> => {
      seen.push(item);
      return Promise.resolve(item);
    };
    await runPool([1, 2, 3], 1, work, () => seen.length === 1);
    expect(seen).toEqual([1]);
  });

  it('lets one image build through at a time, also after a failed one', async () => {
    const exclusive = oneAtATime();
    const log: string[] = [];
    const build =
      (name: string, fails = false) =>
      async (): Promise<void> => {
        log.push(`${name} starts`);
        await Bun.sleep(1);
        log.push(`${name} ends`);
        if (fails) throw new Error(name);
      };
    const outcomes = await Promise.allSettled([exclusive(build('a', true)), exclusive(build('b'))]);
    expect(outcomes.map(({ status }) => status)).toEqual(['rejected', 'fulfilled']);
    expect(log).toEqual(['a starts', 'a ends', 'b starts', 'b ends']);
  });

  it('releases every combination even when one cleanup fails, and reports it', async () => {
    const released: string[] = [];
    const failing = (): Promise<void> => Promise.reject(new Error('c1 stuck'));
    const working = (): Promise<void> => {
      released.push('c2');
      return Promise.resolve();
    };
    const reason = await releaseAll([failing, working]).catch((error: unknown) => String(error));
    expect(released).toEqual(['c2']);
    expect(reason).toContain('c1 stuck');
  });

  it('a cleanup that is running is joined, not skipped; a later one runs again', async () => {
    let finished = 0;
    const release = sharedRun(async () => {
      await Bun.sleep(5);
      finished += 1;
    });
    const first = release();
    // Ctrl+C while the combination cleans up: it may only go on once that is done.
    await release();
    expect(finished).toBe(1);
    await first;
    await release();
    expect(finished).toBe(2);
  });

  it('a cleanup that failed can be tried again', async () => {
    let calls = 0;
    const release = sharedRun(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('database busy')) : Promise.resolve();
    });
    expect(await release().catch((error: unknown) => String(error))).toContain('database busy');
    await release();
    expect(calls).toBe(2);
  });
});

describe('Ctrl+C during a run', () => {
  const interrupt = async (release: (() => Promise<void>) | undefined) => {
    const lines: string[] = [];
    const codes: number[] = [];
    await interruptRun({
      release,
      say: (text) => lines.push(text),
      exit: (code) => codes.push(code),
    });
    return { lines, codes };
  };

  it('releases the running combination, keeps the work folder and exits 130', async () => {
    let released = 0;
    const { lines, codes } = await interrupt(async () => {
      released += 1;
    });
    expect(released).toBe(1);
    expect(lines.at(0)).toContain('Interrupted');
    expect(lines.at(-1)).toContain('Work folder kept');
    expect(lines.some((line) => line.includes('Cleanup failed'))).toBe(false);
    expect(codes).toEqual([130]);
  });

  it('says when the cleanup fails and still exits 130', async () => {
    const { lines, codes } = await interrupt(() => Promise.reject(new Error('database busy')));
    expect(lines).toContain(
      'Cleanup failed (Error: database busy); run bun run env dev acceptance --clean.',
    );
    expect(lines.at(-1)).toContain('Work folder kept');
    expect(codes).toEqual([130]);
  });

  it('exits 130 when no combination is running', async () => {
    const { lines, codes } = await interrupt(undefined);
    expect(lines).toHaveLength(2);
    expect(codes).toEqual([130]);
  });
});

describe('the wizard driver', () => {
  const ESC = String.fromCharCode(27);

  it('reads the screen without colours and finds the option under the cursor', () => {
    const screen = `${ESC}[36m◆${ESC}[39m  What do you want to scaffold?\n│  ○ Module — standalone\n│  ${ESC}[32m●${ESC}[39m Module — header + detail ${ESC}[2m(a document)${ESC}[22m\n`;
    expect(plainText(screen)).not.toContain(ESC);
    expect(activeOption(screen)).toBe('Module — header + detail (a document)');
    expect(activeOption('nothing selectable')).toBeUndefined();
  });

  it('finds the cursor in the real wizard, whatever terminal started the run', async () => {
    // The variables clack reads on Windows to choose Unicode over its ASCII fallback (`>`).
    const terminal = ['CI', 'WT_SESSION', 'TERMINUS_SUBLIME', 'ConEmuTask', 'TERM_PROGRAM'];
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !terminal.includes(name) && name !== 'TERM'),
    );
    const child = Bun.spawn(['bun', 'scripts/scaffold.ts'], {
      env: { ...inherited, ...WIZARD_ENV },
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    // No cursor found within 10 s: stop the wizard, so the stream ends and the screen is shown.
    const deadline = setTimeout(() => {
      child.kill();
    }, 10_000);
    let screen = '';
    try {
      const decoder = new TextDecoder();
      for await (const chunk of child.stdout) {
        screen += decoder.decode(chunk);
        if (activeOption(screen) !== undefined) break;
      }
    } finally {
      clearTimeout(deadline);
      child.kill();
    }
    expect({ active: activeOption(screen), screen: plainText(screen) }).toMatchObject({
      active: expect.stringMatching(/^Module — standalone/),
    });
  }, 20_000);

  it('turns an answer into keys', () => {
    const keys = (turn: Turn): string => keysOf(turn);
    expect(keys({ question: 'q', text: 'products' })).toBe(`${KEYS.clear}products${KEYS.enter}`);
    expect(keys({ question: 'q', confirm: true })).toBe(`y${KEYS.enter}`);
    expect(keys({ question: 'q', confirm: false })).toBe(`n${KEYS.enter}`);
    expect(keys({ question: 'q', cancel: true })).toBe(KEYS.ctrlC);
    expect(keys({ question: 'q', enter: true })).toBe(KEYS.enter);
  });
});

const COMMAND_OUTPUT = [
  'Project initialization completed',
  `Created admin ${ADMIN_EMAIL} (id 1)`,
  'the module name "products" is already used',
  'two levels at most',
  '[dry run] Scaffolding',
  'Usage: bun run scaffold',
  'unknown kind "partner"',
  '[feature:enable] Nothing was written (--dry-run).',
].join('\n');

const reply = (
  status: number,
  data: Record<string, unknown> | unknown[] = {},
  headers?: HeadersInit,
): HttpResult => ({
  status,
  // A list endpoint answers an array ('data' is typed as an object for the common case).
  json: { success: status < 400, status_code: status, data: data as Record<string, unknown> },
  headers: new Headers(headers),
});

const GATEWAY = 'src/modules/partner-gateway';
const FILE_STORAGE = ['src/core/files/index.ts', 'src/database/schema/domain/files.schema.ts'];

interface FakeMachine {
  ctx: AcceptanceContext;
  /** Commands run, in order; wizard sessions as `wizard: <command>`. */
  commands: string[];
  /** The answers given to each wizard session. */
  conversations: Turn[][];
  released: () => number;
}

/**
 * A well-behaved machine and API: every command succeeds or fails as asked, each request gets what
 * the real server answers to it (no token → 401, an empty body → 400, a partner reference twice →
 * 409, a webhook signed with the secret the step configured → 2xx). Running the real steps against
 * it proves their order, the paths and bodies they send, and the answers they give the wizard.
 */
const fakeMachine = (combo: Combo, overrides: Partial<AcceptanceContext> = {}): FakeMachine => {
  const commands: string[] = [];
  const conversations: Turn[][] = [];
  const env = new Map<string, string>();
  const references = new Set<string>();
  const events = new Set<string>();
  const files = new Set<string>([
    ...(combo.keepExamples ? ['src/modules/orders', 'src/modules/user-posts'] : []),
    ...(combo.setupKeepsPartner ? [GATEWAY] : []),
    ...(combo.setupKeepsFiles ? FILE_STORAGE : []),
  ]);
  let nextId = 0;
  let released = 0;
  /** RBAC: has the new user (token `a1`, a login) been given the role yet? */
  let readerHasRole = false;

  const webhook = (body: string, headers: Record<string, string>): HttpResult => {
    const timestamp = headers['x-globex-timestamp'] ?? '';
    const secret = env.get('GLOBEX_WEBHOOK_SECRET') ?? '';
    const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    if (headers['x-globex-signature'] !== `v1=${digest}`) return reply(401);
    const { id } = JSON.parse(body) as { id: string };
    const duplicate = events.has(id);
    events.add(id);
    return reply(200, { received: true, duplicate });
  };

  const partner = (method: string, body: string, headers: Record<string, string>): HttpResult => {
    if (!Object.keys(headers).some((name) => name.startsWith('x-partner-'))) return reply(401);
    if (method === 'GET') return reply(200);
    const { partner_reference: reference } = JSON.parse(body) as { partner_reference: string };
    const seen = references.has(reference);
    references.add(reference);
    return reply(seen ? 409 : 201, { id: 'p1' });
  };

  const answer = (
    method: string,
    path: string,
    options: Parameters<AcceptanceContext['http']>[2] = {},
  ): HttpResult => {
    const body = options.raw ?? (options.body === undefined ? '' : JSON.stringify(options.body));
    const headers = options.headers ?? {};
    if (path === '/api/health') return reply(200);
    if (path === '/api/v1/auth/login') {
      return reply(200, { access_token: 'a1' }, { 'set-cookie': 'refresh_token=r1; HttpOnly' });
    }
    if (path === '/api/v1/auth/refresh') {
      return reply(headers.cookie === 'refresh_token=r1' ? 200 : 401, { access_token: 'a2' });
    }
    if (path === '/api/webhooks/globex') return webhook(body, headers);
    if (path.startsWith('/api/v1/partner/')) return partner(method, body, headers);
    if (options.token === undefined) return reply(401);
    // RBAC: the admin holds everything (token a2, from refresh); a fresh login (a1) only what it was given.
    if (path === '/api/v1/permissions/options') {
      const permissions = [{ id: 'perm-users-read', key: 'users.read', grantable: true }];
      return reply(200, [{ group: 'users', permissions }]);
    }
    if (method === 'PUT' && /^\/api\/v1\/roles\/[^/]+\/permissions$/.test(path)) {
      const added = body.includes('perm-users-read')
        ? [{ id: 'perm-users-read', key: 'users.read' }]
        : [];
      return reply(200, { added, removed: [], unchanged: [] });
    }
    if (path === '/api/v1/roles/options') {
      // Every role created so far is grantable for the admin (ids from POST: id-<n>).
      const ids = Array.from({ length: nextId }, (_, index) => `id-${String(index + 1)}`);
      return reply(
        200,
        ids.map((id) => ({ id, key: id, grantable: true })),
      );
    }
    if (method === 'GET' && /^\/api\/v1\/users\/[^/]+\/roles$/.test(path)) {
      return reply(200, [{ id: 'role-user', key: 'user' }]);
    }
    if (method === 'PUT' && /^\/api\/v1\/users\/[^/]+\/roles$/.test(path)) {
      // The default role must be sent back, or the replace would revoke it.
      readerHasRole = body.includes('role-user');
      const removed = readerHasRole ? [] : [{ id: 'role-user', key: 'user' }];
      return reply(200, { added: [], removed, unchanged: [] });
    }
    if (path.startsWith('/api/v1/permissions?')) {
      const endpoints = [{ method: 'GET', path: '/api/v1/users', summary: 'List users' }];
      return reply(200, [{ id: 'perm-users-read', key: 'users.read', endpoints }]);
    }
    if (method === 'PUT' && /^\/api\/v1\/users\/[^/]+\/roles\//.test(path)) {
      readerHasRole = true;
      return reply(201);
    }
    if (method === 'PUT' && path.startsWith('/api/v1/roles/')) return reply(201);
    if (path === '/api/v1/me/permissions') {
      return reply(200, { super_admin: false, permissions: readerHasRole ? ['users.read'] : [] });
    }
    if (path === '/api/v1/users' && method === 'GET' && options.token === 'a1' && !readerHasRole) {
      return reply(403);
    }
    if (body === '{}' || path.includes('per_page=1000')) return reply(400);
    if (method !== 'POST') return reply(200);
    nextId += 1;
    return reply(201, { id: `id-${String(nextId)}`, api_key: 'pk', secret: 's' });
  };

  /** What the wizard writes for the answers the steps give (checked by expectFiles). */
  const WIZARD_FILES: Record<string, string[]> = {
    products: ['src/modules/products/products.routes.ts'],
    reviews: ['src/modules/products/product-reviews/product-reviews.routes.ts'],
    'refund-notifications': [
      'src/integrations/globex/globex.webhook.ts',
      'src/modules/refund-notifications',
    ],
  };

  const ctx: AcceptanceContext = {
    combo,
    state: new Map(),
    cloneRepository: () => Promise.resolve(),
    run: (command, options = {}) => {
      commands.push(command.join(' '));
      if (command.join(' ') === 'bun run feature:enable partner') files.add(GATEWAY);
      if (command.join(' ') === 'bun run feature:enable files') {
        for (const file of FILE_STORAGE) files.add(file);
      }
      // Like a real project: the partner commands only with the gateway.
      const help = command.join(' ') === 'bun run help';
      return Promise.resolve({
        exitCode: options.expect === 'failure' ? 1 : 0,
        output: help
          ? files.has(GATEWAY)
            ? 'partner:sign  Sign a partner request'
            : 'start:dev'
          : COMMAND_OUTPUT,
      });
    },
    converse: (command, turns, options = {}) => {
      commands.push(`wizard: ${command.join(' ')}`);
      conversations.push([...turns]);
      const typed = turns.flatMap((turn) => ('text' in turn ? [turn.text] : []));
      const confirmed = turns.some((turn) => 'confirm' in turn && turn.confirm);
      if (confirmed)
        for (const name of typed) for (const file of WIZARD_FILES[name] ?? []) files.add(file);
      return Promise.resolve({
        exitCode: options.expect === 'failure' ? 1 : 0,
        output: COMMAND_OUTPUT,
      });
    },
    http: (method, path, options) => Promise.resolve(answer(method, path, options)),
    databaseUnavailable: () => Promise.resolve(undefined),
    createDatabase: () => Promise.resolve(),
    releaseDatabase: () => {
      released += 1;
      return Promise.resolve();
    },
    startServer: () => Promise.resolve(),
    setEnv: (name, value) => {
      env.set(name, value);
    },
    exists: (path) => files.has(path),
    readFile: (path) =>
      ({
        'README.md': `# ${PROJECT_TITLE}\n`,
        'CHANGELOG.md': projectChangelog('1.0.0'),
        '.env.example': files.has('src/core/files/index.ts') ? 'FILES_STORAGE=\n' : '',
      })[path] ?? '',
    fingerprint: () => Promise.resolve('unchanged'),
    differencesFromSetup: () => Promise.resolve([]),
    dockerUnavailable: () => Promise.resolve(undefined),
    dockerBuild: (target) => {
      commands.push(`docker build ${target ?? 'runner'}`);
      return Promise.resolve();
    },
    ...overrides,
  };
  return { ctx, commands, conversations, released: () => released };
};

const silentReporter = (): {
  reporter: Parameters<typeof runCombo>[2];
  lines: string[];
} => {
  const lines: string[] = [];
  return {
    lines,
    reporter: {
      start: () => undefined,
      begin: () => undefined,
      end: () => 1000,
      skipped: (step: StepLabel, reason: string) => {
        lines.push(`skipped ${step.title}: ${reason}`);
      },
      line: (text: string) => {
        lines.push(text);
      },
    },
  };
};

const runAll = async (
  machine: FakeMachine,
  steps: readonly AcceptanceStep[] = ACCEPTANCE_STEPS,
): Promise<{ result: ComboResult; lines: string[] }> => {
  const { reporter, lines } = silentReporter();
  const result = await runCombo(steps, machine.ctx, reporter, {
    open: (index) => `log-${String(index + 1)}`,
    tail: (file) => `    │ last lines of ${file}`,
  });
  return { result, lines };
};

describe('a cleanup that fails', () => {
  const stuck = (): Promise<void> => Promise.reject(new Error('connection refused'));
  const step = (run: () => Promise<void>): AcceptanceStep => ({
    stage: 'C',
    title: 'Start the server',
    minutes: 0,
    run,
  });

  it('fails its combination and names the log, the run goes on', async () => {
    const work = async (releaseDatabase: () => Promise<void>) =>
      runAll(fakeMachine(NEW_PROJECT, { releaseDatabase }), [step(() => Promise.resolve())]);
    const [failed, passed] = await runPool([stuck, () => Promise.resolve()], 1, work);
    expect(failed.result.failedStep).toBe('Cleanup after the last step');
    expect(failed.result.logFile).toBe('log-1');
    expect(failed.lines.join('\n')).toContain('connection refused');
    expect(failed.lines.join('\n')).toContain('bun run env dev acceptance --clean');
    expect(failed.lines.join('\n')).toContain('full log: log-1');
    expect(passed.result.failedStep).toBeUndefined();
  });

  it('does not hide the step that failed first', async () => {
    const { result, lines } = await runAll(fakeMachine(NEW_PROJECT, { releaseDatabase: stuck }), [
      step(() => Promise.reject(new Error('not ready'))),
    ]);
    expect(result.failedStep).toBe('Start the server');
    expect(lines.join('\n')).toContain('not ready');
    expect(lines.join('\n')).toContain('connection refused');
  });
});

describe('the steps against a well-behaved machine', () => {
  it('a new project: every stage passes, the wizard is answered three times plus No and Ctrl+C', async () => {
    const machine = fakeMachine(NEW_PROJECT);
    const { result } = await runAll(machine);
    expect(result.failedStep).toBeUndefined();
    expect(
      Object.fromEntries(Object.entries(result.stages).map(([s, r]) => [s, r?.status])),
    ).toEqual({
      A: 'ok',
      B: 'ok',
      C: 'ok',
      D: 'ok',
    });
    expect(machine.commands.filter((c) => c.startsWith('wizard:'))).toEqual([
      'wizard: bun run setup',
      'wizard: bun run scaffold',
      'wizard: bun run scaffold:module',
      'wizard: bun run scaffold:webhook',
      'wizard: bun run scaffold:module',
      'wizard: bun run scaffold',
    ]);
    expect(machine.conversations.at(0)).toEqual([
      { question: 'Project name', text: 'acceptance-demo' },
      { question: 'Title (README heading', text: PROJECT_TITLE },
      { question: 'Description', enter: true },
      { question: 'Keep the example modules', confirm: false },
      { question: 'Accept calls from partner systems', confirm: true },
      { question: 'Store files', confirm: true },
      { question: 'Apply these changes?', confirm: true },
    ]);
    expect(machine.conversations.at(2)).toEqual([
      { question: 'What do you want to scaffold?', select: 'Module — dependent 1:N' },
      { question: 'Parent module', select: 'products' },
      { question: 'Child (1:N) name', text: 'reviews' },
      { question: 'Singular of "reviews"', enter: true },
      { question: 'Write these files?', confirm: true },
    ]);
    expect(machine.conversations.at(-1)).toEqual([
      { question: 'What do you want to scaffold?', cancel: true },
    ]);
    expect(machine.commands).toContain(
      'bun scripts/scaffold.ts module specs --parent=products --one',
    );
    expect(machine.commands).toContain('bun run scaffold:integration acme-mail');
    expect(machine.commands).toContain('docker build tools');
    // Once as the last step of stage C, once more after the combination (no-op by then).
    expect(machine.released()).toBe(2);
  });

  it('--keep-examples: setup keeps them and their routes answer', async () => {
    const machine = fakeMachine(KEEP_EXAMPLES);
    const { result } = await runAll(machine);
    expect(result.failedStep).toBeUndefined();
    expect(machine.commands).toContain(
      `bun run setup acceptance-demo --title=${PROJECT_TITLE} --keep-examples`,
    );
  });

  it('without the optional features: the wizard removes both, scaffold partner is refused', async () => {
    const machine = fakeMachine(NO_FEATURES);
    const { result } = await runAll(machine);
    expect(result.failedStep).toBeUndefined();
    for (const question of ['Remove the partner gateway', 'Remove the file storage']) {
      expect(machine.conversations.at(0)).toContainEqual({ question, confirm: true });
    }
    expect(machine.commands).toContain('bun scripts/scaffold.ts partner shipments');
    expect(machine.commands.filter((one) => one.startsWith('bun run feature:enable'))).toEqual([]);
  });

  it('a project without the file storage that still has a part of it fails setup, naming it', async () => {
    const machine = fakeMachine(NO_FEATURES);
    const exists = machine.ctx.exists;
    machine.ctx.exists = (path) => path === FILE_STORAGE[1] || exists(path);
    const { result, lines } = await runAll(machine);
    expect(result.failedStep).toStartWith('bun run setup');
    expect(lines.join('\n')).toContain('the files table still there');
  });

  describe('feature:enable partner and files after a setup without them', () => {
    const ENABLE_STEP = /^bun run feature:enable partner, then files/;

    it('tries --dry-run, enables, generates, compares; then the gateway answers', async () => {
      const setups: unknown[] = [];
      const requests: string[] = [];
      const machine = fakeMachine(ENABLE_FEATURES, {
        differencesFromSetup: (args, then) => {
          setups.push(args, then);
          return Promise.resolve([]);
        },
      });
      const http = machine.ctx.http;
      machine.ctx.http = (method, path, options) => {
        requests.push(`${method} ${path}`);
        return http(method, path, options);
      };
      const { result } = await runAll(machine);
      expect(result.failedStep).toBeUndefined();
      expect(machine.conversations.at(0)).toContainEqual({
        question: 'Remove the partner gateway',
        confirm: true,
      });
      const start = machine.commands.indexOf('git add -A');
      expect(machine.commands.slice(start, start + 15)).toEqual([
        'git add -A',
        'git commit -m chore(setup): set up the project',
        'git ls-files docs/plans',
        'bun run scaffold module parcels',
        'git add -A',
        'git commit -m feat(parcels): add the parcels module',
        'bun run feature:enable partner --dry-run',
        'bun run feature:enable partner',
        'bun run help',
        'git add -A',
        'git commit -m feat(partner): bring back the partner gateway',
        'bun run feature:enable files',
        'bun run db:generate',
        'bun run openapi:update',
        'bun run validate:full',
      ]);
      // The reference gets the same answers and the same module, but keeps both features.
      expect(setups).toEqual([
        ['acceptance-demo', `--title=${PROJECT_TITLE}`],
        [['bun', 'run', 'scaffold', 'module', 'parcels']],
      ]);
      expect(requests).toContain('GET /api/health');
      // partner:start
      expect(requests).toContain('GET /api/v1/partner/ping');
      expect(requests).toContain('POST /api/v1/partner/shipments');
      // partner:end
    });

    it('fails when a file differs from a project that kept both, naming it', async () => {
      const { result, lines } = await runAll(
        fakeMachine(ENABLE_FEATURES, {
          differencesFromSetup: () => Promise.resolve(['src/app.ts']),
        }),
      );
      expect(result.failedStep).toMatch(ENABLE_STEP);
      expect(lines.join('\n')).toContain('different: src/app.ts');
    });

    it('fails when --dry-run writes a file', async () => {
      let calls = 0;
      const { result, lines } = await runAll(
        fakeMachine(ENABLE_FEATURES, {
          fingerprint: () => Promise.resolve(String((calls += 1))),
        }),
      );
      expect(result.failedStep).toMatch(ENABLE_STEP);
      expect(lines.join('\n')).toContain('--dry-run writes nothing');
    });

    it('is skipped by the other combinations', async () => {
      for (const combo of [NEW_PROJECT, KEEP_EXAMPLES, NO_FEATURES]) {
        const machine = fakeMachine(combo);
        const { lines } = await runAll(machine);
        expect(lines.some((line) => /^skipped bun run feature:enable/.test(line))).toBe(true);
        expect(machine.commands).not.toContain('bun run feature:enable partner');
        expect(machine.commands).toContain('git commit -m chore(setup): set up the project');
      }
    });
  });

  it('setup that leaves the examples of a new project fails the step', async () => {
    const machine = fakeMachine(NEW_PROJECT, { exists: (path) => path === 'src/modules/orders' });
    const { result } = await runAll(machine);
    expect(result.failedStep).toBe(
      'bun run setup: the wizard (combinations 1, 3, 4) or flags (combination 2)',
    );
  });

  it("setup that keeps the boilerplate's CHANGELOG.md fails the step", async () => {
    const machine = fakeMachine(NEW_PROJECT, {
      readFile: (path) =>
        path === 'CHANGELOG.md'
          ? '# Changelog\n\n## [1.0.0] - 2026-10-30\n'
          : `# ${PROJECT_TITLE}\n`,
    });
    const { result, lines } = await runAll(machine);
    expect(result.failedStep).toBe(
      'bun run setup: the wizard (combinations 1, 3, 4) or flags (combination 2)',
    );
    expect(lines.join('\n')).toContain('## [1.0.0] - 2026-10-30');
  });

  it("a work plan of the boilerplate in the project's first commit fails the step", async () => {
    const machine = fakeMachine(NEW_PROJECT);
    const { run } = machine.ctx;
    machine.ctx.run = async (command, options) => {
      const result = await run(command, options);
      return command.includes('docs/plans')
        ? { ...result, output: 'docs/plans/2026-01-01-other-plan.md\ndocs/plans/README.md\n' }
        : result;
    };
    const { result, lines } = await runAll(machine);
    expect(result.failedStep).toBe('First commit of the project, through its own Git hooks');
    expect(lines.join('\n')).toContain('docs/plans/2026-01-01-other-plan.md');
  });

  it('skips stage C and D with the reason, and still releases the database', async () => {
    const machine = fakeMachine(NEW_PROJECT, {
      databaseUnavailable: () => Promise.resolve('--no-db'),
      dockerUnavailable: () => Promise.resolve('Docker is not running'),
    });
    const { result, lines } = await runAll(machine);
    expect(result.failedStep).toBeUndefined();
    expect(result.stages.C).toEqual({ status: 'skipped', ms: 0, reason: '--no-db' });
    expect(result.stages.D).toEqual({
      status: 'skipped',
      ms: 0,
      reason: 'Docker is not running',
    });
    // A step that belongs to another combination leaves no reason on a stage that ran.
    expect(result.stages.A).toEqual({ status: 'ok', ms: expect.any(Number) as number });
    expect(lines).toContain('skipped Database: create, db:migrate, seed:admin: --no-db');
    expect(lines).toContain('skipped Docker: the tools image: Docker is not running');
    expect(machine.released()).toBe(1);
  });

  it('stops at the first answer that disagrees, shows expected / actual and the log, skips the rest', async () => {
    const machine = fakeMachine(NEW_PROJECT);
    const http = machine.ctx.http;
    machine.ctx.http = (method, path, options) =>
      method === 'POST' && path === '/api/v1/products' && options?.token !== undefined
        ? Promise.resolve(reply(500))
        : http(method, path, options);
    const { result, lines } = await runAll(machine);
    expect(result.failedStep).toBe('HTTP: products, invoices with lines, audit entries');
    expect(result.stages.C?.status).toBe('failed');
    expect(result.stages.D).toBeUndefined();
    const failure = lines.find((line) => line.includes('expected:')) ?? '';
    expect(failure).toContain('expected: create a product → 201');
    expect(failure).toContain('actual:   500');
    expect(failure).toContain('full log: log-');
    expect(lines.filter((line) => line.includes('an earlier step failed'))).toHaveLength(
      ACCEPTANCE_STEPS.findIndex((s) => s.stage === 'D') +
        2 -
        ACCEPTANCE_STEPS.findIndex((s) => s.title.startsWith('HTTP: products')) -
        1,
    );
    expect(machine.released()).toBe(1);
  });

  it('a project without the gateway whose bun run help still lists partner:sign fails setup', async () => {
    // Every command succeeds; only the help still names the removed command.
    const machine = fakeMachine(NO_FEATURES, {
      run: (command) =>
        Promise.resolve({
          exitCode: 0,
          output:
            command.join(' ') === 'bun run help'
              ? 'partner:sign  Sign a partner request'
              : COMMAND_OUTPUT,
        }),
    });
    const { result, lines } = await runAll(machine);
    expect(result.failedStep).toStartWith('bun run setup');
    expect(lines.join('\n')).toContain('bun run help does not list partner:sign');
  });

  it('the wizard that wrote other files fails its step', async () => {
    const machine = fakeMachine(NEW_PROJECT, {
      converse: (command) =>
        Promise.resolve({ exitCode: 0, output: command.includes('setup') ? COMMAND_OUTPUT : '' }),
    });
    const { result, lines } = await runAll(machine);
    expect(result.failedStep).toBe('Wizard (bun run scaffold): standalone module products');
    expect(lines.join('\n')).toContain('missing src/modules/products/products.routes.ts');
  });

  it('answering No that changed a file fails the cancel step', async () => {
    let calls = 0;
    const machine = fakeMachine(NEW_PROJECT, {
      fingerprint: () => Promise.resolve((calls += 1) === 2 ? 'changed' : 'same'),
    });
    const { result } = await runAll(machine);
    expect(result.failedStep).toBe('Wizard: answering No, then Ctrl+C, writes nothing');
  });

  it('an error that is not a StepFailure is shown with its message', async () => {
    const machine = fakeMachine(NEW_PROJECT, {
      cloneRepository: () => Promise.reject(new Error('disk full')),
    });
    const { result, lines } = await runAll(machine);
    expect(result.failedStep).toBe('Clone the commit under test into the work folder');
    expect(lines.join('\n')).toContain('disk full');
  });

  it('StepFailure says what was expected and what happened', () => {
    expect(new StepFailure('201', '500').message).toBe('expected 201, got 500');
  });
});
