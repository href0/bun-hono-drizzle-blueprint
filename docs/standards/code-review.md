# Code Review

Read this file when: a change is done and its gates are green, a step or a whole plan is about to be called finished, a release is prepared, or someone asks for a review. Agents follow the skill `review-code`, which routes here.

---

## 1. What a review is for

The gates ([quality-gates.md](quality-gates.md)) prove what a machine can check. A review looks for the rest: a wrong assumption, a path nobody tested, a rule only a reader can judge. It does not repeat the gates, and it does not start while one is red. The acceptance run tests only a commit: when a change needs it and is not committed yet, the review goes first, names it under *Not verified*, and it must pass on that commit before the merge.

- **Every change** is reviewed before it is reported as finished (R97): a feature, a fix, a refactor, a script, a document. Small changes get a short review, not none.
- **A verdict is not the approval.** The review says whether the change is ready; the person who merges it approves it.
- **It is no proof that there are no bugs.** It proves that the whole change was read again, and that every finding was fixed, refuted or written down.

## 2. Who reviews

| Change | Reviewer |
|---|---|
| Authentication, permissions, inbound channels, webhooks, secrets, logging of personal data | **Separate** |
| Repository bases, transactions, locks, migrations, a table with existing rows | **Separate** |
| The API contract (`openapi:check` shows a change that is not `docs`) | **Separate** |
| What every project gets: `src/core/`, setup, the scaffold CLI and its templates, gates, CI, the `Dockerfile` | **Separate** |
| The closing review of a plan, and the whole range of a release (since the last tag) | **Separate** |
| Everything else: one module within its layers, tests, documents | The author, as its own pass after the work |

A **separate reviewer** did not write the change and starts without its history: another person, a subagent or a new agent session. It gets the scope (§3), this file and the goal of the change in one or two sentences — not the author's reasoning, which would only be read back as an argument. It reads and runs checks; it changes nothing. When no separate reviewer is available, the author reviews and the report says so (`self-reviewed; separate reviewer required`): the change then waits for the user's decision.

## 3. How to review

1. **Fix the scope.** Name what is read: the uncommitted change (`git status --short`, untracked files included), a commit range (`git diff <base>..HEAD`), or the range since the last tag. Record its content ID:

   ```bash
   # uncommitted: the tree a commit of everything would have (a temporary index; staging is untouched)
   (export GIT_INDEX_FILE="$(mktemp -u)"; git read-tree HEAD && git add -A && git write-tree; rm -f "$GIT_INDEX_FILE")
   # committed
   git rev-parse 'HEAD^{tree}'
   ```

   The two are equal when the commit holds exactly what was reviewed. Compute both in the repository that commits: a copy with another `core.fileMode` records other file modes, and so another ID for the same text.
2. **Read the whole diff**, then what surrounds it: the callers of a changed function, the other users of a changed table, key or type, the documents that name it. A long diff is read in parts, never sampled; what was not read is named in the report.
3. **Ask the questions of §4** for the areas the change touches.
4. **Try to refute every finding** before reporting it: read the code that would prevent it, or run it (a failing test, a request, a query against a local database). What stays unproven is reported as an **assumption**, not as a fact.
5. **Report** each finding with `file:line`, what goes wrong and with which input, how it was proven, a proposed fix, and its weight:

   | Weight | Meaning | Before the change is finished |
   |---|---|---|
   | **Blocker** | Wrong result, lost or exposed data, a broken contract, a broken rule of `ARCHITECTURE.md` §12 | Fixed |
   | **Should fix** | Works, but fails in a case that will occur, or misleads the next reader | Fixed, or accepted by the user and recorded in the backlog (`decisions.md` §3) |
   | **Note** | An improvement or a question | Free to leave |

6. **Review the fixes** too: they are new code. Read the diff of the fix and what it touches, not everything again. Still not approved after two such rounds → stop and give the user what is open; the design is then the likely problem, not the code.

Problems outside the change are reported apart and never fixed on the way.

## 4. What to look for

### 4.1 Rules only a review checks

Every rule marked `[review-only]` in `ARCHITECTURE.md` §12 is here (`test/docs-sync.test.ts` compares the two lists):

| Rule | Question |
|---|---|
| R13 | Does every answer pass a transformer, and does no new column of an entity reach a client by accident? |
| R19 | Is a breaking change of a live endpoint a new version, and not a label waved through? |
| R22 | Does nothing depend on the time zone of the process or the database session? |
| R37 | Does every custom read start from `this.scoped(...)`, every raw query filter `deleted_at` itself? |
| R47 | Is a hand-written inbound write unique per caller reference, so that a retry does not run it twice? |
| R56 | Does every cache key come from `CACHE_KEYS` or a `defineCachePrefix()` prefix? |
| R81 | Did the acceptance run pass on the release commit, and are the skipped stages named? |
| R85 | Is every field a cursor list sorts by never changed after the insert, and does the table have the index of [database.md](database.md) §6 for it and for the default order? |
| R97 | Was this review done as §2 and §3 ask? |
| R98 | Do rows that belong to somebody have their scope in every repository that reaches them (the table's own, its details and dependents), and in cache keys, raw queries and ids taken from a body? |
| R99 | Is every amount, rate and measured quantity an `exactDecimal()`, and is it added and compared in SQL or with `decimal.util.ts`, never through `Number()`, `+` or `<`? |

Notes marked `[review-only]` inside a standard belong to the files of the areas touched.

### 4.2 Questions per change

| Area | Questions |
|---|---|
| **Purpose** | Does it do what was asked, all of it and nothing else? Is a deviation written down? |
| **Failure paths** | What happens with nothing, one, very many; a missing row; a second call; a vendor or Redis that is down? Is any error swallowed? |
| **Other paths to the same data** | Is a new check also on the sibling routes, the bulk endpoint, the seed, the job, the cached copy? |
| **Two at once** | What if two requests do this together, or the process dies halfway? Is work that must follow a commit in `afterCommit`? |
| **Existing data and versions** | Does the migration work on a table with rows, and with the old version still serving ([deployment.md](../deployment.md))? |
| **Clients** | Does a client that works today still work: field names, codes, order, defaults? |
| **Size and cost** | Can one request make the answer, the log or a query grow without a limit? Is there a query per row? |
| **Tests** | Does each new test fail when the change is taken back? Could a green check be checking nothing (an empty list, a wrong path, a skipped file)? |
| **Generated projects** | Does it hold after `bun run setup` in each variant, and in a project with modules of its own? |
| **Words** | Do standards, comments, messages and examples still say what the code does? Are renamed things renamed everywhere (`git grep`)? |

A plan's closing review also walks the checklist in [`docs/plans/README.md`](../plans/README.md).

## 5. Verdict and record

- **APPROVED** — the gates are green (acceptance: §1), the whole scope was read, no blocker is open, and every "should fix" is fixed or accepted by the user.
- **CHANGES REQUESTED** — anything else.

The verdict belongs to the content ID it names. Any later change makes it void — except the line that records the review itself: review what changed and give a new verdict. Before committing or opening a pull request, compare the ID; a rebase changes it without changing the work, so then compare the diff.

```text
Review     : APPROVED | CHANGES REQUESTED
Scope      : <uncommitted change | base..head>, <n> files, content <tree ID>
Reviewer   : separate (<who or what>) | author
Not read   : <parts left out, and why | none>
Findings   : <n> blocker · <n> should fix · <n> notes
  - [blocker] <file:line> — <what goes wrong, with which input> — <how proven | assumption> → <fixed | open | accepted: backlog>
```

It is part of the report of the change ([quality-gates.md](quality-gates.md) §4) and of the pull request (section *Review*, [git-workflow.md](git-workflow.md) §3.2); for a step of a plan, one line goes into its log.
