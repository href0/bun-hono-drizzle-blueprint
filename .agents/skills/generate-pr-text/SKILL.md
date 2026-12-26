---
name: generate-pr-text
description: Generate a pull request title and description for the current branch (its commits against main and the verification that was run), and open the pull request once the user allowed it. Use when asked for a PR title, PR description or PR text, or to open a pull request.
---

# Generate PR Text

Write the title and description of a pull request for the current branch. Open the pull request only when the user allowed it for this branch; **never approve or merge it** (the user does, on GitHub). The format (title, the template's sections, what the checklist may claim) has one source: `docs/standards/git-workflow.md` §3.2 — read it first, and the sections of `.github/pull_request_template.md`.

## Steps

1. **Find the branch's changes**: `git fetch origin`, then `git log --oneline origin/main..HEAD` and `git diff --stat origin/main...HEAD`. No commits → tell the user the branch has nothing to merge, and stop. Uncommitted changes → say they are not part of the pull request.
2. **Read the commits** (`git log origin/main..HEAD --format=%B`) and the diff where a commit message does not explain a change.
3. **Collect the verification evidence** from this session: which gates ran on this branch's content and their results (tests, coverage, `test:int`, `verify:scaffold`, `acceptance`, chaos tests), and what was not run. Never tick an item that did not run on this content; `openapi:check` decides "No API contract change". The *Review* section takes the verdict of the skill `review-code` for this content (`docs/standards/code-review.md` §5); without one, run the review first or write that it is missing.
4. **Write** the title and the description per `docs/standards/git-workflow.md` §3.2.
5. **Output** two fenced blocks, the title and the description. Allowed to open it → `gh pr create --base main --head <branch> --title … --body-file <file>` with exactly that text, then report its link and the result of the CI checks; not asked yet → ask, together with the permission to push.
6. Remind the user of the merge step in `docs/standards/git-workflow.md` §3.3 (CI green, Rebase and merge).
