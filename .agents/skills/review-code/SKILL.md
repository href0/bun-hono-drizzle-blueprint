---
name: review-code
description: Review a finished change before it is called done — read the whole diff and its callers, refute every finding, and give a verdict (APPROVED / CHANGES REQUESTED) tied to the exact content that was read. Use after the gates are green for every change, plan step, plan closing or release, or when asked to review code, a diff, a branch or a commit range.
---

# Review a Change (router)

How a review is done, what it looks for and the form of the verdict have one source: `docs/standards/code-review.md` — read it in full now. This skill only orders the work.

## Steps

1. **Gates first**: they are green on this content (skill `finish-change`, steps 1–4; acceptance needs a commit: `code-review.md` §1). Red → stop, there is nothing to review yet.
2. **Scope**: name the change, count its files (untracked ones too) and record the content ID (`code-review.md` §3).
3. **Pick the reviewer** with the table in `code-review.md` §2. A separate reviewer is a subagent or a new session with a fresh context: give it the scope, the content ID, the goal in one or two sentences and the path of `code-review.md`; tell it to change nothing and to return findings only. Do not give it your reasoning. This skill is the project's standing request for that one reviewer; it covers no other agents. None available → review yourself and say so in the verdict.
4. **Review** as `code-review.md` §3 and §4 say. You are the separate reviewer yourself → return the findings and stop here.
5. **Check each finding** you receive against the code before acting on it: a reviewer can be wrong too. Fix what is confirmed, run the gates it touches again, and review the fix. Ask the user before accepting a "should fix" as it is, and before a fix that goes beyond the change.
6. **Verdict** in the form of `code-review.md` §5, in the report of the change. Never write APPROVED for content that was not read, or that changed since. Then stop: committing and merging wait for the user (`.agents/AGENTS.md`).
