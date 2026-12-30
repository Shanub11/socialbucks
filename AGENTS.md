# AGENTS.md - CPX / socialbucks (rules for every task)

Require production-grade security and quality for every change. No shortcuts, no TODOs.

## Read first
1. docs/local/codex-handoff.md (context, progress, plan). If missing, ask the owner.
2. docs/engineering/agent-rules.md. Where it mentions Freebuff, apply it to you too; this file wins on conflicts.
3. docs/adr/, docs/runbooks/, apps/web/AGENTS.md (read the Next.js docs in node_modules before writing Next code).

## How we work
- Plan before code: state the goal, files to touch, tests and risks. Wait for approval on anything that
  touches money, auth, tokens, schema, migrations, dependencies or CI.
- One small slice per branch (prefix cx/), one PR. Data layer and tests first, then UI.
- Never commit, push, merge, rebase, reset or switch branches. The owner does all git writes.
  Give him explicit `git add` file lists (never `git add .`).
- Use Windows PowerShell. Start every command block with `cd` to the appropriate repository directory.
  Quote paths with brackets or parentheses and use ":(literal)path" with git.
- At most one question per reply. Never claim a result you did not see.
- If the code conflicts with the task, stop and say so.

## Secrets
- Never open, print or copy any .env* file or environment variable value.
- Never use production or staging credentials. Never run the worker against a hosted database.
- The GitHub repo is PUBLIC. Put no secrets, personal data, business details or unfixed-vulnerability
  write-ups in committed files.

## Tests
- Never edit or delete an existing test unless the owner approves the exact file.
- A test must fail if the behaviour it guards is removed.
- Database tests are run by the owner only. Never run web and worker database suites at the same time.
- Before handing over: `pnpm exec tsc --noEmit`, `pnpm exec eslint src` (in apps/web) and the non-database tests.

## Security and money invariants
- API routes: authenticate, then authorise (existing helpers), then strict zod validation. Never trust
  ids, roles or amounts from the client. Errors must not leak which emails or records exist.
- Money: Prisma Decimal(12,2) in the database, BigInt minor units in code. Never floats for arithmetic.
- PayoutEvent is append-only. State changes are compare-and-swap with status in the WHERE clause.
- Never weaken CHECK constraints or triggers to make something pass.
- Tokens are encrypted at rest and never reach the client or logs.
- Client components must not import, at runtime, anything that loads @repo/database
  (for example lib/invites/constants, lib/slots/constants, lib/settlement/money).
- Pages get data only from lib functions, never Prisma directly (new code).
- Dependencies: ask first; versions at least 14 days old (pnpm minimumReleaseAge).
- Supabase: only `prisma migrate status` and `migrate deploy` through the session pooler (:5432).
  Never `migrate dev`, `reset` or `db push`. The package script "migrate" runs `migrate dev`: do not use it.

## Review
- The session that writes money, auth or token code must not be its only reviewer. Before the owner commits,
  ask for a review in a fresh session, and list exactly which files he should read himself.

## Never stage
.freebuff/project-id, packages/database/src/generated/** (line-ending noise after prisma generate), docs/local/**.
