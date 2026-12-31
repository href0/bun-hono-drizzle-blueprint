# Quality Gates & Commands

Read this file when: running checks before finishing a change (definition of done: §4), adding a `package.json` script, adding an ESLint rule, or wondering why a commit / push / CI job failed. `test/docs-sync.test.ts` fails when a `package.json` script is missing from the command table (§3).

---

## 1. Where each gate runs

```
[1] git commit                                (fast — staged files and types)
      └─ pre-commit (Husky)
            ├─ lint-staged        → ESLint strictTypeChecked --fix + Prettier on staged files
            ├─ tsc --noEmit       → strict typecheck of the whole project
            └─ ls-lint            → folder and single-dot file names (kebab-case)

[2] commit message
      └─ commit-msg (Husky)
            └─ commitlint         → Conventional Commits (git-workflow.md)

[3] git push                                  (whole project)
      └─ pre-push (Husky)
            └─ validate:full      → typecheck → lint → ls-lint → format:check → depcruise → knip
                                     → lint:setup → db:check → openapi:check → lint:branch → test + coverage gate

[4] CI (GitHub Actions, .github/workflows/ci.yml) — every push to main and every pull request
      ├─ job verify       → branch name + commitlint (PR) → typecheck → lint → ls-lint → format:check
      │                     → depcruise → knip → lint:setup → db:check → openapi:check → unit + e2e tests + coverage gate → build
      │                     → verify:scaffold
      ├─ job audit        → bun run deps:audit (known vulnerabilities, R94)
      ├─ job integration  → bun run test:int (PostgreSQL 16 + Redis 7 service containers)
      │                     (+ an S3 server for the storage tests) <!-- files -->
      ├─ job docker       → build runner + tools images → migrate with tools → runner healthy (R79)
      └─ job docs         → bun run docs:build (sidebar, astro build, link check) (R80)
```

Local hooks can be skipped with `--no-verify`; CI runs everything again, branch name and commit messages included — every gate of `validate:full` as its own step, so a failure names its gate (`test/ci-gates.test.ts` fails when a gate added to `validate` has no CI step; `lint:branch` is the one replaced, by `validate-branch-name -t <head_ref>`, because a pull request is checked out detached). `bun test` (and so `test:cov`) runs every `*.test.ts` — unit tests in `src/` and `scripts/`, e2e and guard tests in `test/`; `test:unit` / `test:e2e` are only local shortcuts. `bun run test:int` is deliberately **not** in pre-push (it needs PostgreSQL + Redis): run it yourself before finishing a change to repositories or repository bases, transactions, migrations, auth, inbound gateways or the cache — the CI job `integration` runs it on every push. Run `bun run verify:scaffold` after changing a scaffold template, the scaffold CLI (`scripts/scaffold.ts`, `scripts/lib/scaffold.ts`) or a core API the templates use (errors, response, middlewares, dto, i18n, openapi, database, http).

Run `bun run acceptance --combo a` ([manual-acceptance.md](manual-acceptance.md)) before every release, and after changing `scripts/setup.ts`, the scaffold CLI or wizard, migrations, the `Dockerfile` or the bootstrap: it is not in pre-push or CI (minutes, real services).

Before a change is finished: `bun run validate:full` and `bun run build` (plus the gates above when they apply) — the full definition of done, the review included, is §4.

## 2. Gate rules

**Coverage gate** (`scripts/check-coverage.ts` — the single source of thresholds, `THRESHOLDS`):

- Counted over source files only (`*.test.ts` and `test/` are excluded): global lines & functions, per-file lines.
- Every file in `src/` must be loaded by at least one test — Bun instruments only imported files, so an untested file shows up as a violation instead of passing silently. Pure barrel re-exports are exempt automatically.
- Bun reports no branch coverage: give every logic branch (classification, status mapping, fallback) an explicit test.
- Exclusions only through `COVERAGE_EXCLUSIONS`, each with a reason and when it goes (`until`); the list is printed on every run.

Hermetic tests, `mock.module()` ban and the integration suite: [testing.md](testing.md).

**ESLint `eslint-disable`** must be narrow and justified: `// eslint-disable-next-line <rule> -- <reason>`. A directive without a reason, without a rule name, or no longer needed fails lint.

**Composing ESLint rules**: in flat config a later override **replaces** the whole `no-restricted-syntax` / `no-restricted-imports` array of an earlier one for files matched by both. Never redefine those rules ad hoc in an override — compose the group constants at the top of `eslint.config.mjs` (`MODULE_SYNTAX_RULES`, `CONTROLLER_SYNTAX_RULES`, …). A new group needs a row in the rule index (`ARCHITECTURE.md` §12) — `test/docs-sync.test.ts` fails otherwise.

**Command line** (R83): `bun run help` prints the registry `COMMAND_GROUPS` of `scripts/lib/commands.ts` — one short line per script, for the terminal; the table of §3 stays the documentation, and both name exactly the `package.json` scripts (`scripts/lib/commands.test.ts`, `test/docs-sync.test.ts`). A new `package.json` script needs its registry entry; a new `scripts/*.ts` its usage in `SCRIPT_USAGE`, read with `readCli` / `exitOnHelp` (`scripts/lib/cli-args.ts`) before anything else — modules with side effects (the database connection) are imported after it, dynamically. Every question goes through the `Prompter` (`terminalPrompter`; `scriptedPrompter` in tests; `@clack/*` and `readline` elsewhere fail lint); without a terminal nothing is asked, flags and stdin do it.

**Prettier** formats `*.ts` only. Markdown is excluded (`.prettierignore`): see [documentation.md](documentation.md).

**One Bun version** (R84): `packageManager` in `package.json` (`bun@<x.y.z>`) is the single source. CI reads it (`oven-sh/setup-bun` with `bun-version-file: package.json`, never `bun-version:`); the base images of `Dockerfile` / `Dockerfile.dev` (`oven/bun:<x.y.z>-alpine`) and the `@types/bun` pin repeat it exactly, so typecheck cannot accept an API the runtime lacks (`test/toolchain.test.ts`). Upgrading Bun = change all four in one commit, then run the gates on the new version.

**Dependency audit** (R94): `bun run deps:audit` fails on a known **high** or **critical** vulnerability in a **production** dependency (`bun audit --prod`), and when the registry gives no answer. Developer tools and the documentation portal (`docs-site/`, its own lockfile) are not in the image and are left to the weekly Dependabot pull requests. It needs the network, so it is a CI job of its own (`audit`), not part of `validate` or the pre-push hook. A new advisory turns it red without a change in the code, and where it is a required check (this boilerplate: [git-workflow.md](git-workflow.md) §3.3) it holds every merge; then, in this order:

1. Update the package: `bun update <name>` (`bun pm why <name>` shows which dependency brings it in).
2. No fix yet, or the fix is a migration of its own: an entry in `AUDIT_EXCEPTIONS` (`scripts/lib/dependency-audit.ts`) with the advisory ID, the reason — what limits the damage meanwhile — and a review date. The gate fails again after that date, and for any other advisory of the same package.

## 3. Commands

| Command | What it does | When |
|---|---|---|
| `bun run help [<command>]` | Prints every command of this project, grouped, one line each — only the scripts `package.json` has, so a project without the partner gateway does not see its commands; `bun run help <command>` adds what it runs and its usage. Every `scripts/*.ts` command also answers `--help` / `-h` without doing anything | Looking for a command or its options |
| `bun run start:dev` | Development server with `.env.dev`, restarted on every change (`bun --env-file=.env.dev --watch src/index.ts`, output through a pipe — [configuration.md](configuration.md) §Environments) | While developing |
| `bun run start:test` | Server with `.env.test` (the test database), no watch | Trying the API against test data |
| `bun run start:stg` | Server with `.env.stg`, no watch — run by a developer, never an AI agent ([configuration.md](configuration.md) §Environments) | A staging server without containers |
| `bun run start:demo` | Server with `.env.demo`, no watch — run by a developer, never an AI agent | A demo server without containers |
| `bun run start:prod` | Server with `.env.prod`, no watch — run by a developer, never an AI agent | A production server without containers |
| `bun run start` | Server with the variables the platform injects (`bun src/index.ts`, no env file) — the production image's command | Containers and servers |
| `bun run env <environment> <command>` | Runs a `package.json` script with `.env.<environment>` only (the API: `start:<environment>`), after printing the target database without credentials (`scripts/with-env.ts`); refuses while `.env`, `.env.local` or another file Bun loads by itself exists. AI agents: dev and test only | Any local command that needs configuration: `bun run env dev db:migrate`, `bun run env test test:int` |
| `bun run build` | Bundles `src/index.ts` into `dist/` (`--target bun`); run by CI. `--external zod-to-json-schema`: an optional package `hono-openapi` tries to load and does without; the bundler would refuse the missing import | Before a release / to prove the bundle builds |
| `bun run typecheck` | TypeScript compiler (`tsc --noEmit`) | After changing types, DTOs, interfaces |
| `bun run lint` | ESLint 9 flat config (`strictTypeChecked` + project rules) | Before committing |
| `bun run lint:fix` | ESLint autofix | On fixable lint errors |
| `bun run lint:ls` | File & folder naming (ls-lint) | After adding files or folders |
| `bun run lint:arch` | Layer boundaries (dependency-cruiser) | After adding imports between layers |
| `bun run lint:deps` | Unused files, exports and dependencies (knip) | After removing / moving code or changing packages |
| `bun run lint:branch` | Branch name format | Before pushing |
| `bun run lint:setup` | Dry run of `scripts/setup.ts`: every `IDENTITY_RULES` and `EXAMPLE_MODULES` entry still matches its file (in a project after `bun run setup`, the examples are gone and only `IDENTITY_RULES` is checked — `--keep-examples`); in the boilerplate, the markers of every optional feature are balanced and a simulated `--no-<feature>` leaves no trace of it in `src/`, `test/`, `.env.example` (a project has no markers left) ([project-setup.md](project-setup.md) §4.2) | After changing a value that carries the project name, an example module's files / registrations, or a line of an optional feature |
| `bun run format` / `bun run format:check` | Prettier writes / checks `src`, `test`, `scripts` (`*.ts`; Markdown never) | `format` before committing if needed; `format:check` is part of `validate` |
| `bun run scaffold <kind> <name> [options] [--dry-run]` | Generates a module (`module <plural> [--variant=standalone\|header-detail\|record]`; header-detail names its detail with `--detail=<plural>`, default `items`), a channel endpoint (e.g. `partner <plural>` with the partner gateway), a vendor webhook receiver (`webhook <plural> --vendor=<vendor>`) or an outbound adapter (`integration <vendor>`) from the `scaffold-module` templates, registers it (`src/app.ts`, schema / config barrels, `APPEND_ONLY_TABLES`, `WEBHOOK_VENDORS`, `INTEGRATION_REGISTRY`), formats what it wrote and prints the next steps; refuses existing files and modules named after a vendor; `--singular=<name>` for irregular plurals, `--vendor-name="…"` for the registry name; never runs migrations — [new-module.md](new-module.md) | Starting a module, endpoint, webhook receiver or vendor adapter | <!-- partner -->
<!-- no-partner: | `bun run scaffold <kind> <name> [options] [--dry-run]` | Generates a module (`module <plural> [--variant=standalone\|header-detail\|record]`; header-detail names its detail with `--detail=<plural>`, default `items`), a vendor webhook receiver (`webhook <plural> --vendor=<vendor>`) or an outbound adapter (`integration <vendor>`) from the `scaffold-module` templates, registers it (`src/app.ts`, schema / config barrels, `APPEND_ONLY_TABLES`, `WEBHOOK_VENDORS`, `INTEGRATION_REGISTRY`), formats what it wrote and prints the next steps; refuses existing files and modules named after a vendor; `--singular=<name>` for irregular plurals, `--vendor-name="…"` for the registry name; never runs migrations — [new-module.md](new-module.md) | Starting a module, endpoint, webhook receiver or vendor adapter | -->
| `bun run scaffold` (no arguments) · `bun run scaffold:module` · `bun run scaffold:webhook` · `bun run scaffold:integration` | The same generator as a wizard, only in a terminal: a menu of the shapes (or straight to one kind), questions with defaults, the plan, a confirmation, then the equivalent flag command; arguments already given are not asked — [new-module.md](new-module.md) §2.1 | Starting one without remembering the flags |
| `bun run scaffold:partner` | The same wizard, straight to a partner endpoint | A new signed partner endpoint | <!-- partner -->
| `bun run verify:scaffold` | Runs `bun run scaffold` for every template (standalone, header-detail — with the default detail and with a multi-word `--detail` —, record, the channel kinds, webhook, integration), then prettier --check, tsc, ESLint, ls-lint, depcruise, knip, the generated tests, real requests, and `bun run test:cov` with the generated modules in place (whole suite + coverage gate: every generated file reaches the per-file threshold); restores every file afterwards | After changing a core API the templates use, a template, or the scaffold CLI |
| `bun run acceptance [--combo 1,2] [--jobs <n>] [--plan] [--ref <ref>] [--no-db] [--keep] [--clean]` | Per setup combination, clones the commit under test next to this repository and goes through what a new developer does — setup, every scaffold variant (the wizard answered by the runner itself), the gates, a database, a running server and every new endpoint over HTTP, the Docker images — with a live board on a terminal (a line per step in a pipe or a log file), logs per step and a summary table; removes everything afterwards ([manual-acceptance.md](manual-acceptance.md)) | Before a release; after changing setup, the scaffold CLI or wizard, migrations, the `Dockerfile` or the bootstrap |
| `bun test` | Unit and e2e tests (hermetic: no real database / Redis) | After changing logic |
| `bun run test:unit` | Only the tests next to the code (`src/`), no coverage | Fast feedback while working on one area |
| `bun run test:e2e` | Only `test/` (e2e, architecture and docs guards) | After changing routes, structure or documents |
| `bun run test:cov` | Tests + coverage gate (`scripts/check-coverage.ts`) | To prove coverage |
| `bun run test:int [name] [--keep-db]` | Integration suite on real PostgreSQL + Redis (`test/integration/*.int.ts`): a disposable database `<name>_it_<run>`, real migrations, dropped afterwards; Redis keys under `<APP_NAME>:int-test:<run>` deleted one by one. Services from `TEST_DATABASE_URL` / `TEST_REDIS_*`, or `DATABASE_URL` / `REDIS_*` when they point at this machine **and** `NODE_ENV` is `development` / `test`; `--dry-run` prints the targets. Never run on a server (staging / production) — CI runs it | After changing repositories, transactions, migrations, auth, inbound gateways or the cache (also CI job `integration`) |
| `bun run validate` | Every static gate (typecheck → lint → ls-lint → format:check → depcruise → knip → lint:setup → db:check → openapi:check → lint:branch), no tests | Quick check without tests |
| **`bun run validate:full`** | **Every gate in order** (`validate` + `test:cov`; also the pre-push hook) | **Required before a pull request** |
| `bun run db:generate` / `bun run db:studio` | drizzle-kit: generate a migration from the schema, open Drizzle Studio | After changing the schema (`db:generate`) |
| `bun run db:migrate` | Applies the migrations `DATABASE_URL` has not run, in one transaction, then syncs the permission registry; prints the failed statement on an error, and refuses a migration older than the newest one that has run (`scripts/migrate.ts`, [database.md](database.md) §4) | After `db:generate` or a pull, on your own database; before a new version starts ([deployment.md](../deployment.md) §3) |
| `bun run db:check` | Compares the schema files with the migrations in `drizzle/`, offline and without writing: fails with the missing SQL when a schema change has no migration, and when drizzle-kit cannot tell (a rename it would ask about, a schema file that does not load) (R92) | Part of `validate` (pre-push, CI) |
| `bun run deps:audit` | Asks the npm registry for known vulnerabilities in the production dependencies: fails on a high or critical one without an entry in `AUDIT_EXCEPTIONS`, on an exception past its review date, and without an answer (R94, §2) | CI job `audit`; after updating dependencies |
| `bun run db:sync-permissions` | Syncs the permission registry (`src/permissions.ts`) into `DATABASE_URL` and creates missing system roles: adds, relabels, retires, restores API permissions; never touches menu permissions; idempotent (`scripts/sync-permissions.ts`) | After adding or changing a `<module>.permissions.ts` without a new migration — `db:migrate` already runs it; the server refuses to start while a key is missing |
| `bun run setup` (in a terminal: the wizard) · `bun run setup <name> [--title "…"] [--description "…"] [--keep-examples] [--dry-run]` | Initializes a fresh clone as a named project (identity and title, examples removed, migrations and the API contract baseline regenerated). Without a name and in a terminal it asks — name, title, description, keep the examples? — shows the plan, confirms, and prints the equivalent command; without a terminal and without a name it only prepares the local env file ([project-setup.md](project-setup.md); skill `init-project`) | Once per new project |
| `bun run feature:enable <feature> [--dry-run]` | Brings back a feature setup removed (`partner`, `files`): replays setup at the boilerplate release the project started from, without and with the feature, and merges the difference into the project's files; stops before writing on a conflict, a changed feature file or uncommitted changes; fills the feature's secrets in the local env file ([project-setup.md](project-setup.md) §4.3, D78–D82) | When a project needs a feature it started without; then what it prints: `bun install` when it adds packages, `db:generate`, `db:migrate`, `openapi:update`, `validate:full` |
| `bun run openapi:check` | Fails on any difference between the API of `createApp()` and the snapshot `docs/api/openapi.json` (each change labelled BREAKING / safe / docs), or between the generated contract documents and `docs/api/*.md` ([openapi.md](openapi.md) §6) | Part of `validate`; after changing a route or a DTO |
| `bun run openapi:update [--allow-breaking]` | Writes the snapshot after you reviewed the changes. In a terminal it shows them and asks (BREAKING has its own question, default No); without one it refuses BREAKING without the flag. Never run by a hook, CI or `scaffold` | After the review of an intended contract change |
| `bun run seed:admin [--email <email>] [--name "<name>"] [--promote]` | Creates the first admin, or `--promote`s an existing user. In a terminal it asks for what is missing (email, name, the password masked and twice); piped, `--email` is required and the password is the first line of stdin | After the first migration; recovery of a locked-out admin |
| `bun run auth:purge-tokens [--days N]` | Deletes expired refresh tokens; in a terminal it shows how many first and asks (default No), a scheduler (no terminal) is never asked | Schedule daily |
| `bun run files:purge [--hours N]` | Deletes uploads no record used within N hours, rows and contents ([files.md](files.md) §8); asks in a terminal like the one above | Schedule daily | <!-- files -->
| `bun run partner:sign --key <pk_…> --url <url> [--method POST --body '<json>'] [--send]` | Signs a partner request (signing v1) and prints headers + curl, or sends it; secret from a masked prompt / stdin | Testing `/api/v1/partner/*` or helping a partner match a signature | <!-- partner -->
| `bun run docs:dev` | Syncs the documents into `docs-site/` and serves the portal at `http://localhost:4321` (first run: `bun install` inside `docs-site/`) | Previewing documentation as a web page |
| `bun run docs:build` | Syncs, builds the static portal (Astro Starlight + Pagefind) and fails on a broken internal link or anchor (`docs-site/check-links.ts`); checked by the CI job `docs`, deployed only by the manual workflow `deploy-docs.yml` | After adding or renaming a document; before publishing the portal |

## 4. Definition of done (every change)

A change is finished when every item that applies holds — for developers and agents alike (agents follow the skill `finish-change`, which routes here):

1. **Gates green**: `bun run validate:full` and `bun run build`; `bun run test:int`, `bun run verify:scaffold` and `bun run acceptance` when §1 requires them.
2. **Tests cover the new behaviour** — unit, plus e2e through `createApp()` when HTTP is involved. Every logic branch (classification, status mapping, fallback) has its own test: Bun's coverage counts lines, not branches.
3. **A new rule is enforced by a machine** (or marked `[review-only]` with the reason), has its row in `ARCHITECTURE.md` §12, and is proven by a chaos test: break it, see the gate fail, restore, `git status` clean.
4. **Docs in the same change**: the topic file in `docs/standards/` ([documentation.md](documentation.md)); routers only when their list of topics changes; `.env.example` for a new variable.
5. **New endpoint**: `describeEndpoint()` with the response schema in `<module>.dto.ts` ([openapi.md](openapi.md)).
6. **API contract changed** (route, DTO, status, security, message, error code): `bun run openapi:check` lists exactly the intended changes; `bun run openapi:update` after the review, `docs/api/` committed with the change ([openapi.md](openapi.md) §6). A new error a route can send is listed in its `describeEndpoint({ errors })` — the contract guard fails the tests otherwise.
7. **New environment variable**: a Zod field in `src/config/` and `.env.example` ([configuration.md](configuration.md)).
8. **A value carrying the project name**: in `IDENTITY_RULES`; `bun run setup demo --dry-run` passes ([configuration.md](configuration.md)).
9. **Schema change**: migration generated (`bun run db:generate`; `db:check` fails without it); applying it is the developer's call ([database.md](database.md) §4).
10. **Reviewed**: the whole change read again after the gates, by the reviewer its risk asks for, with the verdict APPROVED for exactly this content ([code-review.md](code-review.md), R97).
11. **Commit**: one Conventional Commit with one valid scope ([git-workflow.md](git-workflow.md) §2); an agent leaves the change in the working tree with a suggested message and commits only when asked.

Report a finished change with what was actually run — never a gate that was skipped as if it had passed:

```text
Change     : <what, in one line>
Branch     : <type>/<slug>
Summary    : <2–4 sentences: what and why>
Files      : <main files>
Verification: validate:full ✅/❌ · build ✅/❌ · test:int ✅/❌/n.a. · verify:scaffold ✅/❌/n.a. · coverage lines <x>% / functions <y>%
Chaos tests: <each broken rule and the gate that caught it | none>
Review     : APPROVED | CHANGES REQUESTED — <separate | author>, content <tree ID>, <n> findings (details: code-review.md §5)
Not verified: <what could not be checked, and why | none>
Suggested commit: <type(scope): subject> (not committed)
```
