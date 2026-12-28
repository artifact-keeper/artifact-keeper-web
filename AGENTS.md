# Agent Instructions

This project uses **bd** (beads) for issue tracking. Run `bd onboard` to get started.

## Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --status in_progress  # Claim work
bd close <id>         # Complete work
bd sync               # Sync with git
```

## Opening a Pull Request

**Every PR MUST add a `CHANGELOG.md` entry, in the same PR as the change.** A change that reaches users but leaves no trace in the changelog is invisible at release time, and reconstructing it afterwards from a merged diff is far harder than writing it while the reasoning is still in your head.

**MANDATORY WORKFLOW:**

1. **Add the entry under `## [Unreleased]`**, never under a released version heading — those are cut at release time. Create the `[Unreleased]` block if it is missing.
2. **Pick the section that matches the change**: `Added`, `Changed`, `Fixed`, `Accessibility`, `Security`, or `Notes`. Add the section if it does not exist yet.
3. **Insert at the TOP of that section** — entries run newest first.
4. **Follow the house format**, one entry per line:
   ```markdown
   - **Short bold summary** (#ISSUE) - what the user saw, why it happened, what changed.
   ```
5. **Reference the ISSUE number, not the PR number** — `(#768)`, not the PR that closed it. The changelog is read by people tracking a problem they reported or hit, and that is the number they hold. Every PR has one, since the `Require Linked Issue` check enforces it. Issues in the backend repository are referenced by full name: `artifact-keeper#2520`.
6. **Lead with the user-visible symptom**, then the mechanism. Someone deciding whether to upgrade must be able to tell whether this affected them without reading the diff.
7. **Record the trade-offs you accepted** — a known cost, a deliberate scope limit, or a trap left in place belongs in the entry. That is what makes the changelog worth reading later.

**CRITICAL RULES:**
- The entry lands in the SAME PR as the change — never "in a follow-up"
- Do NOT invent a new version heading; new work goes under `[Unreleased]`
- Do NOT write the entry from the diff alone — state the symptom and the cause, not the files touched
- A genuinely user-invisible change (internal refactor, test-only, CI) MAY skip the entry, but you MUST say so explicitly in the PR description rather than silently omitting it

## Internationalization

On a page that already uses `next-intl`, put user-facing text in its catalog
under `src/i18n/locales/`, not in JSX, and run `npm run check:i18n`. When
extracting a page, keep the English output and accessible names byte-identical
and do not edit existing test expectations. The conventions are in the
"Internationalization" section of `ARCHITECTURE.md`.

## Landing the Plane (Session Completion)

**When ending a work session**, you MUST complete ALL steps below. Work is NOT complete until `git push` succeeds.

**MANDATORY WORKFLOW:**

1. **File issues for remaining work** - Create issues for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **PUSH TO REMOTE** - This is MANDATORY:
   ```bash
   git pull --rebase
   bd sync
   git push
   git status  # MUST show "up to date with origin"
   ```
5. **Clean up** - Clear stashes, prune remote branches
6. **Verify** - All changes committed AND pushed
7. **Hand off** - Provide context for next session

**CRITICAL RULES:**
- Work is NOT complete until `git push` succeeds
- NEVER stop before pushing - that leaves work stranded locally
- NEVER say "ready to push when you are" - YOU must push
- If push fails, resolve and retry until it succeeds


<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
