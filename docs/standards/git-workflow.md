# Git Workflow & Commits

Read this file when: creating a branch, writing a commit message, or preparing a pull request. Agents generate the texts with the skills `generate-commit-text` and `generate-pr-text` (both follow this file).

---

## 1. Branches

- `<type>/<slug>` with `<type>` ∈ `feat`, `fix`, `hotfix`, `chore`, `docs`, `test`, `refactor`, `ci`, `perf` (e.g. `feat/login-api`), or an environment branch: `main`, `master`, `development`, `staging`, `prod`, `boilerplate`.
- Enforced by `.validate-branch-namerc.json` — `bun run lint:branch` (pre-push) and the CI job `verify`.
- This boilerplate repository uses `main` + one branch per step (D0); derived projects may use `development → staging → prod` (skill `update-version`).

### 1.1 Releasing this boilerplate

1. Branch `chore/release-vX.Y.Z` from `main`. Version: **MAJOR** when a derived project must change its own code to take the release (a repository base, an envelope, an environment variable renamed or removed), **MINOR** for a new capability, **PATCH** for a fix. Which one is due when: below.
2. The skill `update-version` sets `package.json` from the branch name and writes the `CHANGELOG.md` entry — what changed **for a derived project**, per area. A MAJOR release also gets *Upgrading a project*: the steps, tried on a project set up from the previous release (D95).
3. `bun run acceptance --combo a` on the release commit ([manual-acceptance.md](manual-acceptance.md)), then a separate reviewer reads the range since the last tag as a whole ([code-review.md](code-review.md) §2; a fix starts this step again), then pull request → CI green → merge into `main` (§3.3).
4. Tag only the merge commit on `main`, after CI on `main` is green: `git tag -a vX.Y.Z -m "vX.Y.Z"`, then `git push origin vX.Y.Z`. A tag is never moved; a fix is the next PATCH.
5. Publish a GitHub Release from the tag (title `vX.Y.Z`, set as the latest release): its notes are the version's `CHANGELOG.md` entry without the `<!-- partner -->` markers, ending with how to start from the tag ([project-setup.md](project-setup.md) §1). New projects find the tags there (README quickstart).

**When to release** (D127): what is on `main` never breaks a derived project, so it can go out as a MINOR or a PATCH at any time.

- **A fix** is released as a PATCH once it is on `main`, **a finished capability** as a MINOR; neither waits for other work. Both unreleased at once: one MINOR.
- **A breaking change does not go to `main` alone.** First look for a form that breaks nothing: the old name keeps working next to the new one, and the changelog names both. Do not mark it `@deprecated`: ESLint (`no-deprecated`) then fails in every project that uses it. A new lint rule or convention test that the code of a project can fail is a breaking change too. Where no such form exists, the branch waits, with a row in the backlog ([decisions.md](../decisions.md) §3), and all of them are merged one after the other for one planned MAJOR.
- **The exception**: a fix for a security hole or for damaged data that cannot be made without breaking something is released at once, as a MAJOR.

### 1.2 Taking boilerplate updates in a derived project

A derived project keeps the boilerplate as the remote `upstream` (skill `init-project`, step 7). Neither `git merge` nor porting the commits works well: `bun run setup` regenerated the migrations, removed the example modules and the marked regions, so files conflict that the project never touched. Take the difference between what `setup` makes of both releases instead (D112), on a branch of your own, with a clean working tree and green gates:

1. **Read** what changes: `git fetch upstream --tags`, then `git show vX.Y.Z:CHANGELOG.md`, every release after yours. Where a release has *Upgrading a project*, its steps complete these.
2. **Repeat your setup on both releases** and apply the difference. `<from>` is `boilerplate.version` in `package.json`; name, title and options are in `boilerplate.setup`, plus `--no-<feature>` for every feature that is `false` in `boilerplate.features`:

   ```bash
   url=$(git remote get-url upstream); tmp=$(mktemp -d); git init -q "$tmp/diff"
   for v in v<from> v<to>; do
     setup_options=(<options>); [ "$v" = v<to> ] && setup_options+=(<new options>)
     git clone -q --branch "$v" "$url" "$tmp/$v"
     (cd "$tmp/$v" && bun install && bun run setup <name> --title "<Title>" "${setup_options[@]}")
     git -C "$tmp/diff" --work-tree="$tmp/$v" add -A
     git -C "$tmp/diff" commit -qm "setup of $v"
   done
   git fetch -q "$tmp/diff" HEAD:boilerplate-next
   git diff --binary boilerplate-next~1 boilerplate-next -- . ':!docs/api' ':!drizzle' ':!CHANGELOG.md' ':!bun.lock' | git apply -3
   ```

   `<new options>` are for `v<to>` alone, usually none. An optional feature that is new in a release (files, `--no-files`) comes with the update, unless its option stands here: your release does not know it yet. `package.json` then records the feature as `false`, and `bun run feature:enable <feature>` brings it later.

   It applies everything or nothing: when it names a file you deleted, exclude that one too (`':!<path>'`) and repeat the last line. Then `git branch -D boilerplate-next` and delete the folder `$tmp`.
3. **Resolve the conflicts**: they are only where you edited the same lines (`theirs` is the new release). `package.json` comes along with its scripts, dependencies and `boilerplate.version` / `boilerplate.commit`; check that both name the new release, `feature:enable` and the next update start from them.
4. **Generate what is yours**: `bun install`; `bun run db:generate` when a table of the platform, or of an example you kept, changed (never take the boilerplate's `drizzle/`); put into the new file what *Upgrading a project* of a release asks for, and only then run `bun run env dev db:migrate` on your own database, without which the server refuses to start; `bun run openapi:check`, then `bun run openapi:update` once its changes are reviewed.
5. **Run the gates** before merging: `bun run validate:full`, `bun run build`, `bun run test:int`.

A single fix between releases can still be taken with `git cherry-pick <commit>`. Never take the example modules, `drizzle/` or `docs/plans/` with it, and check that Git did not apply a change of a removed example to a module of your own (`git checkout HEAD -- src/modules/<yours>` before `--continue`).

Bringing back a feature `bun run setup` removed is not an update: `bun run feature:enable <feature>` takes it from the release the project started from ([project-setup.md](project-setup.md) §4.3).

## 2. Commit messages (Conventional Commits)

```
<type>(<scope>): <subject>

<body: what and why, lines ≤ 100 characters>
```

| Type | For |
|---|---|
| `feat` | A new capability |
| `fix` | A bug fix |
| `refactor` | Code change without behaviour change |
| `perf` | Performance |
| `test` | Tests only |
| `docs` | Documentation only |
| `chore` | Configuration, tooling, dependencies |
| `build` | Build system / container image |
| `ci` | CI pipeline |
| `revert` | Reverting an earlier commit |

The allowed types are exactly `type-enum` in `commitlint.config.ts` — there is **no** `style` (formatting-only changes are `chore`).

- **Subject**: lowercase imperative ("add", "fix", not "added"), no trailing period, aim for ≤ 72 characters (the hard header limit is 100).
- **Body**: blank line after the subject; bullet points saying what changed and why; every line ≤ 100 characters (`body-max-line-length`).
- Concise English by default (Indonesian when the user asks).
- Enforced by the `commit-msg` hook and, for pull requests, the CI job `verify`.

**Scopes** — exactly one per commit, required. `commitlint.config.ts` builds the allowed list when you commit: the fixed scopes below plus every folder of the source tree, so a new module or vendor is a valid scope the moment it exists (and a removed one stops being valid):

| Area | Scopes |
|---|---|
| From the source tree | `<module>` (every folder of `src/modules/`, dependent modules included: `users`, `project-tasks`), `core/<area>` (`core/cache`), `database/<folder>` (`database/schema`), `integrations/<vendor>`, `utils/<name>` (from `<name>.util.ts`) |
| Application & layers | `app`, `config`, `core`, `database`, `database/migrations`, `utils`, `integrations` |
| Inbound channels | `webhooks`, `conventions` (channel and naming conventions) |
| Partner gateway | `partner` (gateway, signing), `partner-auth` | <!-- partner -->
| Quality gates & tooling | `quality-gates`, `deps`, `lint`, `scripts`, `ci`, `docker`, `scaffold` (templates, `verify:scaffold`), `setup` (`bun run setup`), `integration` (`test:int`) |
| Reviews, docs, agents | `review` (fixes from a review), `standards`, `architecture`, `agents`, `skills`, `plans`, `readme`, `release` |

A commit spanning several areas takes the scope of its main purpose (`feat(database): …` for a new repository base with its templates and docs). Enforced by the `commit-msg` hook and the CI job `verify`; the fixed scopes in this table and `PLATFORM_SCOPES` in `commitlint.config.ts` are kept equal by `test/commit-scopes.test.ts`.

Examples: `feat(users): add user registration endpoint with password hashing` · `fix(core/cache): resolve fail-open bypass on redis timeout` · `docs(standards): move coding standards into docs/standards`.

## 3. Pull requests

### 3.1 Before opening one

`bun run validate:full` and `bun run build`, plus `bun run test:int` / `bun run verify:scaffold` / `bun run acceptance --combo a` when [quality-gates.md](quality-gates.md) §1 says so, and the review with the verdict APPROVED ([code-review.md](code-review.md)).

### 3.2 Title and description

- **Title**: the header of the change's main commit, `<type>(<scope>): <subject>` (§2) — one type, one scope, imperative, ≤ 72 characters. With several commits, the one that names the purpose of the whole branch.
- **Description**: the sections of `.github/pull_request_template.md`, in English:
  - **What and why** — two to four sentences on the problem and the outcome, then one bullet per change a reviewer should know (behaviour, contract, rules, docs). Say "No API contract change" when `openapi:check` is unchanged; otherwise list the contract changes and whether any is `BREAKING`.
  - **Checklist** — tick only what was actually run on this branch, with its result (tests, coverage); an item that does not apply says so. Chaos tests for a new rule: the rule that was broken and the gate that caught it.
  - **Review** — the verdict, who reviewed, the content ID, and every finding that was accepted instead of fixed ([code-review.md](code-review.md) §5).
  - **Not verified** — what could not be checked and why, or "None".
- Agents produce both with the skill `generate-pr-text`, and open the pull request once the user allowed it for that branch. Approving and merging stay with the user.

### 3.3 Merging into `main` (this boilerplate)

`main` is protected by a repository ruleset: a pull request is required, the CI checks `verify`, `audit`, `integration`, `docker` and `docs` must pass on an up-to-date branch, the history stays linear, force pushes and deletion are blocked. Merge with **Rebase and merge** — each commit lands on `main` as reviewed, with a new hash — then update the local branch with `git pull --ff-only` and delete the merged branch (`git branch -d`, and on GitHub). A derived project sets up its own protection.
