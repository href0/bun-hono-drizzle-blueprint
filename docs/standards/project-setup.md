# Project Setup (`bun run setup`)

Read this file when: starting a new project from this boilerplate, or changing what `bun run setup` renames or removes.

---

## 1. What it does

Start from a **release tag**, not from `main`: `git clone --branch vX.Y.Z <repo_url> <name>`, then `git switch -c main` (a clone of a tag is a detached HEAD). A tag is what `bun run acceptance` proved and `CHANGELOG.md` describes, and what `package.json` → `boilerplate.version` then truly names; `main` may hold unreleased changes. Updates later come from newer tags ([git-workflow.md](git-workflow.md) §1.2).

A fresh clone carries the boilerplate's identity (`bun-hono-drizzle-blueprint`) and its example modules. `bun run setup` turns it into **your** project, once, before the first migration:

| Mode | Command | Does |
|---|---|---|
| Env only | `bun run setup` without a terminal, or in CI | Creates `.env.dev` from `.env.example` and fills the secrets the app refuses to start without (`JWT_SECRET`; `PARTNER_SECRET_KEYS`, `PARTNER_SECRET_ACTIVE_KEY_ID` only while `.env.example` declares them, i.e. with the partner gateway). An existing `.env.dev` keeps every value; a `.env` from before D62 is renamed to `.env.dev` when there is none yet; nothing is printed |
| Wizard | `bun run setup` in a terminal | Asks the questions of §3, shows the plan, asks before changing anything, then runs the full setup |
| Flags | `bun run setup <name> [--title "…"] [--description "…"] [--keep-examples] [--no-partner] [--no-files] [--dry-run]` | The full setup without questions — what the wizard prints at the end, what an AI agent runs (skill `init-project`) |

The full setup:

1. **Renames the identity** (registry `IDENTITY_RULES` in `scripts/setup.ts`):

   | Where | Becomes (`order-service`) |
   |---|---|
   | `package.json`, `bun.lock` | package name `order-service` (+ the description) |
   | `.env.example`, `src/config/app.config.ts` | `APP_NAME=order-service`; database `order_service_db` in `DATABASE_URL` / `POSTGRES_DB` |
   | `docker-compose.yml`, `docker-compose.dev.yml` | container prefix and database fallbacks |
   | `README.md`, docs portal (`docs-site/`) | the title: `--title`, or derived from the name (`Order Service`) |

2. **Removes the examples** (registry `EXAMPLE_MODULES`; kept with `--keep-examples`):

   | Example | What goes |
   |---|---|
   | Header + detail | `src/modules/orders` (with `order_items`) |
   | Dependent modules | `src/modules/projects` and its `project-tasks/` (1:N), `project-budgets/` (1:1), `project-comments/` (1:N, cursor list) |
   | Files attached to a record | `src/modules/projects/project-attachments/` | <!-- files -->
   | Vendor webhook | `src/integrations/demo-pay` + `src/modules/payment-notifications`, `DEMO_PAY_*` |
   | Outbound adapter | `src/integrations/jsonplaceholder` + `src/modules/user-posts` (`/users/:id/external-posts`), `JSONPLACEHOLDER_*` |

   Each with its schema, tests, registrations (`src/app.ts`, barrels, registry, its `<CONST>.all` line in the permission registry `src/permissions.ts`) and lines in the standards. Then the migrations are **regenerated from scratch** (one clean `0000`: a new project has no database yet) and the API contract baseline (`docs/api/`) is rewritten without the examples. What stays is the platform: `users`, `auth`, `health`, the audit trail, the webhook inbox — and the optional features (the partner gateway with its ping / echo, the file storage) unless step 3 removes them.

3. **Keeps or removes each optional feature** (§4): kept, only its markers are dropped; `--no-partner` removes the partner gateway, `--no-files` the file storage (then the migrations and the contract baseline are regenerated as in step 2).

4. **Records the origin** in `package.json` → `boilerplate`: the boilerplate version, the commit it was cloned at (when the clone has git history), `features`, e.g. `{ "partner": true, "files": true }`, and `setup` (`name`, `title`, `keepExamples`: what `feature:enable` replays, D78, D84; a project from before them has `partner: true | false` and no `setup`, still read). It marks the project as initialized and is what `bun run feature:enable` needs (§4.3). On that first setup only, `CHANGELOG.md` starts over (`scripts/lib/project-changelog.ts`): the boilerplate's entries describe its releases, not yours, so the file keeps one line naming the release you started from and an empty `[Unreleased]`; the boilerplate's history stays readable from its tags (`git show vX.Y.Z:CHANGELOG.md`, [git-workflow.md](git-workflow.md) §1.2). The boilerplate's own work plans in `docs/plans/` go too (D111): its unfinished work is not yours; the guide `docs/plans/README.md` stays. Write your first plan after setup: everything else in that folder is removed.

5. **Prepares the env file** as in "Env only"; an existing one gets the new `APP_NAME` only — check `DATABASE_URL` / `POSTGRES_DB` in it yourself.

6. From then on `bun run lint:setup` checks the identity only: the examples and the features you kept are your code, change them freely.

Always look first: `--dry-run` (or the wizard's plan) prints every file it would change and every example it would remove, and changes nothing.

## 2. Options

| Option | Meaning |
|---|---|
| `<name>` | kebab-case (`order-service`): package, `APP_NAME`, container prefix; the database is `<snake_case>_db` |
| `--title "<title>"` | README heading and portal title, when the derived one is wrong (`api-gateway` → `Api Gateway`, but you want `API Gateway`). At most 80 characters; no quotes, backslashes, `$` or line breaks |
| `--description "<text>"` | One line for `package.json` |
| `--keep-examples` | Keep the example modules as a reference (the migrations then stay as they are) |
| `--no-partner` | Remove the partner gateway (§4) — for a project that never accepts calls from partner systems |
| `--no-files` | Remove the file storage (§4), with the Excel and CSV export and import, the PDF and the runner of heavy jobs — for a project that never stores, exports or imports files, nor makes a PDF |
| `--dry-run` | Print the plan, change nothing |

Both value forms work: `--title "API Gateway"` and `--title="API Gateway"`. An unknown option or a second name is refused with the usage.

A new option is added to `SETUP_USAGE` and classified in `SETUP_OPTION_COVERAGE` (`scripts/lib/acceptance.ts`, R91); one that changes what the project contains gets an acceptance combination ([manual-acceptance.md](manual-acceptance.md) §2).

## 3. The wizard

`bun run setup` in a terminal, without a name:

| Question | Answer |
|---|---|
| Project name | kebab-case, checked as you type (`Order Service` is refused with the reason) |
| Title | pre-filled with the derived title: Enter keeps it, or edit it |
| Description | one line, or Enter to skip |
| Keep the example modules … as a reference? | default No |
| Accept calls from partner systems (partner gateway …)? | default **Yes**; No shows what would be removed (a note) and asks *Remove the partner gateway from this project?* (default No — a No keeps the gateway) |
| Store files (file storage …)? | default **Yes**; No works the same way: a note, then *Remove the file storage, with its export, import and jobs, from this project?* |
| Apply these changes? | after the plan; default No |

```text
◇  Project name (kebab-case: package, APP_NAME, database <name>_db)
│  order-service
◇  Title (README heading, docs portal)
│  Order Service API
◇  Description (one line for package.json; Enter to skip)
│
◇  Keep the example modules (orders, projects, demo-pay, user-posts) as a reference?
│  No
◇  Accept calls from partner systems (partner gateway: signed API keys, partner-credentials)?
│  Yes
◇  Store files (uploads on disk or S3, Excel/CSV export and import, PDF, heavy jobs)?
│  Yes
│
◇  Plan — nothing is changed yet ──────────────────────────────────╮
│  name=order-service db=order_service_db title="Order Service API" │
│  Would update package.json → package name                         │
│  …                                                                │
│  Would regenerate database migrations from scratch (drizzle/)     │
├───────────────────────────────────────────────────────────────────╯
◇  Apply these changes?
│  Yes
◇  Project initialization completed successfully
◇  Changes ─╮  Update package.json → package name …
◇  Next steps ─╮  1. Make sure PostgreSQL and Redis are running …
◇  Same result without the wizard ─╮  bun run setup order-service --title="Order Service API"
└  Project initialization completed successfully
```

While it applies the changes the spinner stands still: setup runs its tools (drizzle-kit, the contract baseline, Prettier) one after the other, synchronously. Without a terminal the output is the plain `[Setup] …` lines, as before.

- **Keys**: Enter accepts a pre-filled answer; grey `e.g. …` text is only an example, never the answer.
- **Cancel**: answer No to *Apply these changes?*, or press Ctrl+C / Esc at any question — nothing is changed (`cancelled: nothing was written`, exit 1).
- `bun run setup --dry-run` in a terminal asks the questions and prints the plan only.
- **Without a terminal** nothing is ever asked (no name = env only). The one exception is `SETUP_WIZARD_STDIN=1`, set only by `bun run acceptance`, which answers the real wizard through a pipe ([manual-acceptance.md](manual-acceptance.md)); never set it by hand.

The wizard and the flags are one code path: the answers become the same arguments, parsed like a typed command (`scripts/lib/setup-wizard.ts`; R61).

## 4. Optional features: partner gateway (`--no-partner`, D39), file storage (`--no-files`, D128)

The partner gateway lets other systems call the API server-to-server with signed requests (signing v1). The file storage keeps the contents of files on disk or S3, and brings the Excel and CSV export and import, the PDF and the runner of heavy jobs ([files.md](files.md)). <!-- files -->
<!-- no-files: The partner gateway lets other systems call the API server-to-server with signed requests (signing v1). The file storage keeps the contents of files on disk or S3, and brings the Excel and CSV export and import, the PDF and the runner of heavy jobs. -->
A project that never needs one can start without it. Both work the same way (§4.2, §4.3).

### 4.1 What the options remove

`--no-files` removes the `only` paths of the `files` entry in `FEATURES` (`src/core/files`, `src/database/files`, `src/modules/files`, the table `files`, its configuration and tests, `test/docker`, `scripts/purge-files.ts`, the standard `files.md`, the guide `files-guide.md`, `docs/api/files.md`), its examples (`project-attachments`, and the tests of the export, import and PDF routes; with `--keep-examples` those routes go from `project-tasks` and `orders` through their marked regions), its marked regions (startup check, `Dockerfile`, compose, CI, documents), the script `files:purge`, its packages (`hucre`, `pdfmake`, and for tests `read-excel-file`, `unpdf`, `@types/pdfmake`, also in `bun.lock`) and the `FILES_*` settings. `--no-partner`:

| What | Where |
|---|---|
| Code and tests only the gateway needs | `only` of the `partner` entry in `FEATURES` (`scripts/lib/feature-prune.ts`, D84): the `partner-credentials` and `partner-gateway` modules, `src/core/partner` (D104), the partner config, schema, signing util, their tests, `scripts/partner-sign.ts`, the partner guide, the `partner.md` scaffold template |
| Partner lines of shared files | every marked region (§4.2): `src/app.ts`, the config, schema and permission barrels, ESLint channels, scaffold kind `partner`, CI, portal, standards, … |
| Scripts | `partner:sign`, `scaffold:partner` |
| Settings | `PARTNER_*` in `.env.example` (and no generated keyring) |

Then the migrations start again from one `0000` without `partner_credentials`, and the contract baseline is rewritten. `bun run scaffold partner …` answers `unknown kind`. Without `--no-partner` nothing of this changes; only the marker lines are dropped.

### 4.2 Markers (boilerplate maintenance)

The lines of a feature in shared files are marked with its name (`partner`, `files`); setup drops the marker lines (feature kept) or the regions (feature removed). Whole lines, one region per place, never nested in a region of the same feature:

| File | Region | Line |
|---|---|---|
| TypeScript / JavaScript | `// partner:start` … `// partner:end` | — |
| `.env.example`, YAML, `Dockerfile`, `.gitignore`, `.dockerignore` | `# partner:start` … `# partner:end` | — |
| Markdown | `<!-- partner:start -->` … `<!-- partner:end -->` | a line ending with the line marker `<!-- partner -->` is kept only with the gateway (works in code fences and table rows); a whole line `<!-- no-partner: <text> -->` becomes `<text>` without it (e.g. a rule row that must keep its ID) |

MDX has no HTML comments: write `.mdx` without partner-only sentences. Code around a region must stay valid without it (split a condition, an import list, an array); setup formats the changed TypeScript with Prettier. `bun run lint:setup` checks in the boilerplate that every marker is balanced, every `only` path of the feature exists, and that the pruned `src/`, `test/` and `.env.example` would not mention the feature any more — a new line of it outside a region fails (R82). What counts as a mention is the name of the feature, or its `trace` pattern when the name is an everyday word (`files`).

### 4.3 Switching a feature on later

`bun run feature:enable partner`, or `files` (D78–D82; one at a time, with a commit between them), on a clean working tree, with the boilerplate as the remote `upstream` ([git-workflow.md](git-workflow.md) §1.2: `git fetch upstream --tags`):

```bash
bun run feature:enable partner --dry-run   # what it would add and change; writes nothing
bun run feature:enable partner
bun run db:generate                        # a migration that adds partner_credentials
bun run env dev db:migrate                 # without it the server refuses to start
bun run openapi:update                     # the contract with the partner routes
bun run validate:full
```

How it works: it exports the boilerplate at the release the project started from (`package.json` → `boilerplate.commit`, else the tag `v<boilerplate.version>`) twice and replays `bun run setup` on it with the project's answers (`boilerplate.setup`) — once without the gateway, once with it. The difference between the two is what the gateway adds: files only it needs are copied, shared files are merged three ways with yours, so your own changes stay; its scripts and packages go into `package.json` (a package you already have keeps your version, and the command names it), `boilerplate.features.partner` becomes `true`, and a keyring is generated into the local env file when it has none (never printed). Generated files (`drizzle/`, `docs/api/`) are left to `db:generate` and `openapi:update`, `bun.lock` to `bun install`; it prints the commands that apply.

It stops before writing anything when the working tree has uncommitted changes, when a change of yours in the code sits right next to a line the gateway brings back (a merge conflict: the file and lines are listed — move your lines away and run it again), when you changed or deleted a code file the gateway needs, or when the release is not in the repository. A copy set up without git history has no source to restore from.

Two things do not stop it. Modules added with `bun run scaffold`: their lines and the gateway's above a `// scaffold:` marker are both kept. Documentation (`*.md`, `docs-site/`) you rewrote or deleted: it stays as it is, and the command lists each file so that you add what it should say about the gateway (`git show <boilerplate.commit>:<file>` shows the original).

A project created before this command exists (it arrives with the boilerplate release that has it) does it by hand, from the boilerplate at `boilerplate.commit` or `v<boilerplate.version>`: copy back the `only` paths of the `partner` entry in `FEATURES`, bring back each marked region of the shared files (`git grep -n "partner:start\|<!-- partner -->" <commit>`), restore the scripts `partner:sign` / `scaffold:partner` and the `PARTNER_*` settings, then the three commands above.

## 5. After setup

1. PostgreSQL and Redis running (native, or `docker compose --env-file .env.dev up -d`).
2. `bun run env dev db:migrate`, then `bun run env dev seed:admin --email <email>` (the password is asked, masked).
3. `bun run start:dev`.
4. A fresh git history is optional: delete `.git`, `git init -b main`, then `bun run prepare` — **required**, it installs the Husky hooks (setup warns while they are missing). Or keep the history with the boilerplate as the remote `upstream` to take its updates later ([git-workflow.md](git-workflow.md) §1.2).
5. Your own decisions go into [`docs/decisions.md`](../decisions.md) §4 as `PD1`, `PD2`, … — `D0`… stay the boilerplate's, so its later decisions arrive without colliding; larger work follows a plan in `docs/plans/` ([README](../plans/README.md)).

## 6. Changing what setup touches (boilerplate maintenance)

- A new file or setting that carries the project name → a rule in `IDENTITY_RULES`.
- A new example → an entry in `EXAMPLE_MODULES`: its paths and every registration line, exactly as written.
- A new line of an optional feature in a shared file → a marked region (§4.2); a new file only it needs → `only` of its entry in `FEATURES`. A new feature that setup can prune is a new entry there (name, `only`, `scripts`, `dependencies`, `envKeys`, `trace`) with markers named after it (`// <name>:start`), a question in the wizard and a `--no-<name>` option; regions of different features may sit side by side or inside each other (D84).
- `bun run lint:setup` (part of `validate`) fails when a rule or an example line no longer matches its file, before anything is written; `bun run acceptance` proves a real setup in a fresh clone, through the wizard, with `--keep-examples` and without the optional features ([configuration.md](configuration.md), item 6; R61).
