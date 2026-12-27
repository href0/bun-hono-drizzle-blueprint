# Acceptance Run (`bun run acceptance`)

Read this file when: preparing a release of this boilerplate, or checking that a change to setup, scaffolding, migrations or the deployment path still works for a new developer.

---

## 1. What it proves

The gates check the code; `verify:scaffold` generates every variant inside this repository and removes them again; `test:int` runs the data layer against real services. None of them follows **a new developer from nothing**: a fresh clone, `bun run setup`, the wizard, a database, a running server, and modules generated one after another and called over HTTP. `bun run acceptance` does exactly that, with one command and **without anyone typing**: it answers the wizard itself, by watching its questions and pressing the keys a person would.

When: before every release (`git-workflow.md` §1.1), and after a change to `scripts/setup.ts`, the scaffold CLI or wizard, migrations, the `Dockerfile` or the bootstrap. It is not part of CI: it takes minutes, and the gates above already run on every push.

## 2. How to run it

```bash
bun run acceptance                         # terminal: environment, what this machine runs, tick the combinations, how many at once, plan, confirm
bun run env dev acceptance --combo 1,3     # no questions (an AI agent, automation); a = all
bun run env dev acceptance --combo a --jobs 2   # two combinations at once (default 4; 1 = one after another)
bun run acceptance --combo 1 --plan        # only the steps and the estimate
bun run acceptance --clean                 # remove work folders and databases of earlier runs
```

Options: `--ref <commit|tag>` (what is tested; default `HEAD`), `--no-db` (skip stage C), `--keep` (keep the work folder even when everything passed).

| Combination | `bun run setup` | Tests |
|---|---|---|
| 1 | `bun run setup` — the wizard, answered by the runner | a new project: examples removed, migrations regenerated |
| 2 | `setup acceptance-demo --title "Acceptance Demo API" --keep-examples` | the generators next to the examples; an example route still answers |
| 3 | `bun run setup` — the wizard, answered No to partners and to files (= `--no-partner --no-files`) | a project without the optional features: its gates pass, `scaffold partner` is refused |
| 4 | as 3, then `bun run feature:enable partner` and `feature:enable files` | both restored into a project with a module of its own: the same files as one that kept them, its gates pass, it answers signed calls over HTTP |

Every `setup` option is classified in `SETUP_OPTION_COVERAGE` (`scripts/lib/acceptance.ts`, R91): an option that changes what the project contains (`--keep-examples`, `--no-partner`, `--no-files`) is chosen by at least one combination and left out by another; one that changes no code (`--title`, `--description`, `--dry-run`) says why it needs none. A new option — a feature setup can prune, a preset — fails `bun run test` until it is classified, so its plan adds the combination with it.

- **The environment** (a terminal, no `--combo` / `--no-db`): when no PostgreSQL is configured the menu first asks which one provides PostgreSQL and Redis — dev (the first choice), test, or none (skip stage C); only environments whose file exists, never stg / demo / prod — and runs itself again through `bun run env <environment> acceptance`. It asks and never assumes: a local command names its environment ([configuration.md](configuration.md), D62). With `--combo` nothing is asked: name it yourself.
- **The menu** (a terminal, no `--combo`): first the stages and what this machine can run — stage C with the PostgreSQL / Redis it would use, or `skipped: <reason>`; stage D `Docker is running`, or skipped —, then the combinations, all ticked (Space toggles one), the plan (what is tested and the estimate; `--plan` lists every step), and `Start the run?` (default No). Without a terminal nothing is asked: `--combo` is required.
- **Several at once** (`--jobs <n>`, or the menu; default 4): each combination has its own work folder, port, database and Redis prefix, and needs about 1.6 GB of memory; on a smaller or busy machine choose fewer; image builds (stage D) wait for each other. A failing combination does not stop the others; Ctrl+C releases all of them. The table shows the time of each combination, `Elapsed` the time of the run.
- **What it tests**: the commit `--ref` (default the last commit), cloned into a work folder `_acceptance/acceptance-<date>-<time>/` **next to** this repository — never the working tree; it says so when there are uncommitted changes.
- **While it runs**, on a terminal: one board, redrawn in place, the same for one combination at a time and for four — per combination its stages (`✓` passed, `•` at it, `·` not yet, `–` skipped, `✗` failed), the steps done, the time and the step it is at; with one or two at once also the last finished steps; at the bottom the whole run. In a pipe or a log file: one line per finished step (`✓ 1m52s` / `✗` / `-` skipped, with the reason) plus a heartbeat every minute; with several at once each line starts with its combination (`c1` … `c4`). The board leaves no line per step behind: to keep the time of every step, pipe the run (`bun run env dev acceptance --combo a | tee acceptance.log`).
- **At the end**, a table: one row per combination, one column per stage, and the verdict: `All passed`, or `Passed, but not tested: stage C (<reason>)` when a stage was skipped — a release needs C.
- **Output**: every command writes to the step's log (`combo-<n>/logs/<nn>-<stage>.log`), never to the screen. A failing step shows the expected and the actual result, the last 30 lines of its log and the log's path; the remaining steps of that combination are skipped, and the next combination still runs. A command still running after 15 minutes is killed and reported as `timed out after 15 min`, not as an ordinary failure.
- **The wizards**: started with `SCAFFOLD_WIZARD_STDIN=1` / `SETUP_WIZARD_STDIN=1`, the switches that let a program answer them through a pipe (`scripts/scaffold.ts`, `scripts/setup.ts`), and `TERM=xterm-256color`, so the prompts draw the same symbols from any terminal (on Windows a plain PowerShell or cmd window would get the ASCII fallback the runner cannot read) — `WIZARD_ENV` in `scripts/lib/acceptance.ts`; the runner waits for each question, moves to the option by its label, types, presses Enter, answers No, presses Ctrl+C. The notes and spinner lines around the questions (plan, changes, next steps) are only read for the result line (`Project initialization completed`).
- **Services (stage C)**: PostgreSQL and Redis from `TEST_DATABASE_URL` / `TEST_REDIS_*`, or the local development settings on a developer machine only, given through `bun run env dev acceptance …` (D62: no env file is loaded otherwise) — the same rules as `bun run test:int` ([testing.md](testing.md), `scripts/lib/test-services.ts`). Not reachable (or `--no-db`) → stage C is skipped with the reason. Each combination gets its own database `<name>_acceptance_c<n>` (marked by a comment) and Redis prefix.
- **Cleanup**: the server, the database and the Redis keys of a combination go when it ends — also after a failure and on Ctrl+C; the Docker images right after they are built. A cleanup that fails (PostgreSQL went away) fails that combination and names the reason, the others go on; `bun run env dev acceptance --clean` then removes the database (without an environment it cannot look for one; the Redis keys of that combination stay). The work folder is removed when everything passed and kept otherwise (`--keep` always). A new run removes what earlier runs left (only folders and databases this runner names and marks).
- **AI agents** run it with `--combo` (no questions without a terminal). It creates and drops its own databases on the local PostgreSQL: ask the developer first, as for any database command ([database.md](database.md) §4).

**What you see** on a terminal:

```text
◇  Running 4 combinations, 2 at once
│
│  ◇ 1  new project                      A ✓  B ✓  C ✓  D –  28/28    3m51s
│  ◐ 2  setup --keep-examples            A ✓  B •  C ·  D ·  16/28    1m52s
│       ✓ Wizard: answering No, then Ctrl+C, writes nothing  1s
│       ✓ Refusals: a taken name, a dependent parent, --dry-run, no terminal  0s
│       db:generate, then the API contract: check fails, update, che…  6s
│  ◐ 3  setup --no-partner --no-files    A •  B ·  C ·  D ·   1/28       1s
│       ✓ Clone the commit under test into the work folder  0s
│       bun install  1s
│  ○ 4  the same, then feature:enable…   A ·  B ·  C ·  D ·   0/28  waiting
│
│  ━━━━━━━━━━━━──────────────────  45/112 steps  3m52s
```

At the end:

```text
Combination                                                                  Stage A  Stage B  Stage C  Stage D  Total
---------------------------------------------------------------------------  -------  -------  -------  -------  -----
1 — new project: setup removes the examples (default)                        ✓ 54s    ✓ 1m04s  ✓ 6s     ✓ 19s    2m23s
2 — setup --keep-examples: generators next to the examples                   ✓ 1m00s  ✓ 59s    ✓ 4s     ✓ 19s    2m22s
3 — setup --no-partner --no-files: a project without the optional features   ✓ 51s    ✓ 52s    ✓ 3s     ✓ 19s    2m05s

All passed. Work folder removed.
```

A failing step stays above the board (its combination stops; the next one still runs; the work folder is kept):

```text
■  Combination 2 failed at step 18/28, stage B (46s)
│  Gates with every generated module: validate:full + build
│      expected: `bun run validate:full` succeeds
│      actual:   exit 1 (the log lines below)
│      │ [Setup] Error: example modules out of sync with the codebase:
│      │ …
│      full log: …/_acceptance/acceptance-20261024-0857/combo-2/logs/18-B.log
```

The estimates in the menu and `--plan` are rough: a run takes a few minutes per combination, depending on the machine.

## 3. Steps

The runner's steps, in order, per combination (`scripts/lib/acceptance.ts`; `test/docs-sync.test.ts` fails when this list and the runner differ):

**A — a new project**

1. **Clone the commit under test into the work folder** — on the branch `test/acceptance`, a name the project's own gates accept.
2. **bun install**
3. **bun run setup: the wizard (combinations 1, 3, 4) or flags (combination 2)** — the wizard answered by the runner (name, title, Enter on the description, No to the examples, Yes to partners and to files — or No and Yes to removing each (3, 4) — Yes to apply), or `--title … --keep-examples`; the README carries the title, the examples (incl. `user-posts`) are removed (1, 3, 4) or kept (2), the partner gateway and the file storage are kept (1, 2) or removed (3, 4), and `bun run help` lists `partner:sign` only with the gateway.
4. **First commit of the project, through its own Git hooks** — as a developer does, so the gates run on a project whose `HEAD` is its own; no work plan of the boilerplate is in it (D111).
5. **bun run feature:enable partner, then files (combination 4): both are back, as if setup had kept them** — the project first gets a module of its own (`parcels`, committed), as a project in use has; `--dry-run` changes no file; then the gateway's module and `partner:sign` are there, that is committed, and the file storage follows; `db:generate` and `openapi:update` run as the next steps ask, and every file equals a second clone with the same module whose setup kept both, apart from what the command leaves alone (`package.json`, `drizzle/`, `docs/api/`, `CHANGELOG.md`, `bun.lock`, local env files). Skipped by combinations 1–3.
6. **Gates of the new project: validate:full + build**

**B — generators**

7. **Wizard (bun run scaffold): standalone module products** — the menu, typed name, Enter on the suggested singular, Yes.
8. **Flags: header-detail module invoices --detail=lines**
9. **Flags: record module audit-entries**
10. **Wizard (bun run scaffold:module): dependent 1:N product-reviews** — the parent picked from the list.
11. **Flags: dependent 1:1 product-specs (--one)**
12. **Flags: partner endpoint shipments (refused without the gateway)** — combination 3: `unknown kind`.
13. **Wizard (bun run scaffold:webhook): refund-notifications from globex** — then the vendor's secret is set, as its next steps ask.
14. **Flags (bun run scaffold:integration): outbound adapter acme-mail** — then its variables are set.
15. **Wizard: answering No, then Ctrl+C, writes nothing**
16. **Refusals: a taken name, a dependent parent, --dry-run, no terminal** — each fails with its message and changes no file.
17. **db:generate, then the API contract: check fails, update, check passes**
18. **Gates with every generated module: validate:full + build**

**C — database and server** (skipped without PostgreSQL / Redis, or with `--no-db`)

19. **Database: create, db:migrate, seed:admin**
20. **Server: health, login, refresh, users, partner ping (with the gateway)** — refresh with the cookie; `/users` with and without a token; combination 2 also an example route; with the gateway a partner credential, a signed and an unsigned ping.
21. **HTTP: RBAC — a role checklist with a permission, given to a new user, who then gets in** — the admin creates a role, finds `users.read` with its endpoints and, in the checklist (`GET /permissions/options`), grantable; saves the role's checklist with it (`PUT /roles/:id/permissions`, `added` lists it) and creates a user; that user gets 403 on `/users`, then — the admin finding the role grantable in the role checklist (`GET /roles/options`) and saving the user's role checklist with the roles they hold plus the new one (`PUT /users/:id/roles`, nothing `removed`) — 200 with the same token, and `GET /me/permissions` lists `users.read`.
22. **HTTP: products, invoices with lines, audit entries** — success, a validation error (400), no token (401).
23. **HTTP: a review and a spec under the product**
24. **HTTP: signed partner shipments (with the gateway), signed globex webhook** — with the gateway 201, the same reference 409, unsigned 401; the signed event 2xx, again `duplicate: true`, a forged signature 401.
25. **test:int: the integration suite of the new project** — on its own disposable database, as the project's CI job `integration` runs it: no core test may depend on an example module or on the partner gateway.
26. **Stop the server, drop the database and the Redis keys**

**D — images** (skipped when Docker is not running; the running container is proven by the CI job `docker`, R79)

27. **Docker: the production image**
28. **Docker: the tools image**

## 4. When a step fails

Read the expected / actual result and the log tail on the screen; the full log is in the kept work folder (`combo-<n>/logs/`), and the project itself in `combo-<n>/project/` — open it, run its commands by hand. A failure caused by the boilerplate is fixed in the boilerplate (commit, then run again) — never by editing the work folder. `bun run acceptance --clean` removes the kept folders and any database a killed run left.
