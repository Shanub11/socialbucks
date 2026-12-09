# Staging runbook

Staging is a separate, disposable Supabase project (`socialbucks-staging`,
region `ap-southeast-2`, free plan) where migrations, the worker and, later, the
payment flow are rehearsed before anything touches production. Nothing real goes
into it: no real creator data, no real tokens, no live payment keys.

The development project is a different project. Never point a staging step at it.

## What the staging project is

- Free plan, nano shared compute, **no backups**. Treat every row as disposable.
- The free plan **pauses the project after 7 days of inactivity**. The worker's
  polling keeps it awake only while the worker is running. If a connection fails
  after a quiet week, open the dashboard and restore the project before
  debugging anything else.
- The Data API was disabled when the project was created. The audit below checks
  the database side of that and does not replace it.

## Rules

1. Never paste a connection string, or any part of one that includes the
   password, into a chat, an issue, a file or an agent prompt. Print the host and
   port only.
2. Put secrets into a shell only from the clipboard, and remove them afterwards.
3. Run only `prisma migrate status` and `prisma migrate deploy` against Supabase.
   Never `migrate dev`, `migrate reset` or `db push`. Note that the package script
   `pnpm --filter @repo/database migrate` runs `prisma migrate dev`, so do not use
   it for anything on Supabase.
4. Start Freebuff only from a shell where `DIRECT_URL`, `DATABASE_URL`,
   `TEST_DATABASE_URL` and `RUN_DB_TESTS` are not set. Child processes inherit
   environment variables.
5. Agents do not run these steps. The owner runs them and pastes the output.
6. If any "Expect" line below does not match, stop and paste the output instead of
   continuing.

## The connection string

In the Supabase dashboard open the staging project, click **Connect**, choose
**Session pooler** (port **5432**), and copy the string. Replace the password
placeholder with the staging database password you set when you created the
project; URL-encode any special characters in it.

The migration and the worker both use the session pooler. Never use the
transaction pooler (port 6543) and never add `pgbouncer=true`; the worker refuses
both (see `docs/runbooks/worker.md`). The direct connection is IPv6-only, so it is
not used here.

## Step 1: point the shell at staging and check where it points

With the string on the clipboard, in PowerShell from the repository root:

```powershell
$env:DIRECT_URL = (Get-Clipboard).Trim()
$u = [Uri]$env:DIRECT_URL
"host: " + $u.Host
"port: " + $u.Port
"user: " + $u.UserInfo.Split(':')[0]
"database: " + $u.AbsolutePath.TrimStart('/')
Remove-Variable u
```

Expect: a host that contains `ap-southeast-2` and ends in `pooler.supabase.com`,
port `5432`, user `postgres.<project ref>` where the ref is the staging project's
reference (dashboard, Project Settings), and database `postgres`.

The user must NOT end in `gvizevoabrinambjqpiw`: that is the development project.
If anything differs, run `Remove-Item Env:DIRECT_URL` and stop. If `[Uri]` throws,
the password probably contains an unencoded special character.

The shell variable wins over `packages\database\.env`, but if `DIRECT_URL` is not
set in the shell, Prisma falls back to that file, which may point at development.
Do not run any Prisma command without checking the variable first.

## Step 2: apply the migrations

```powershell
cd packages\database
pnpm exec prisma migrate status
pnpm exec prisma migrate deploy
pnpm exec prisma migrate status
cd ..\..
```

Expect: the first status reports the migrations as not yet applied (a fresh
project); `deploy` applies all 8 migrations without an error, ending with
`20261121000000_enable_rls_and_revoke_data_api_grants`; the last status reports
`Database schema is up to date!`. PowerShell may show `NativeCommandError` around
pnpm output; that is known noise.

Then hand the string to the worker's variable name and clear the old one:

```powershell
$env:DATABASE_URL = $env:DIRECT_URL
Remove-Item Env:DIRECT_URL
```

## Step 3: audit the database before the worker has ever run

`docs/runbooks/staging-rls-audit.sql` is read-only. It returns one row with one
JSON column named `audit`, listing for the `public` and `pgboss` schemas each
table's row-level-security state and whether `anon` or `authenticated` hold any
privilege, plus schema access and default privileges. It contains object names and
privilege names only, so it is safe to paste.

Copy it, then in the dashboard open **SQL Editor**, start a new query, paste, and
run:

```powershell
Get-Content docs\runbooks\staging-rls-audit.sql -Raw | Set-Clipboard
```

Expect: `ok` is `true`; `problems` is `[]`; `api_roles_present` lists `anon` and
`authenticated`; `pgboss_schema_present` is `false`; every `public` table shows
`rls_enabled: true` and empty grants for both roles.

Expected warnings: `default_privilege_for_api_role` for object types `S`
(sequences) and `f` (functions) in `public`. The RLS migration revokes the default
privileges on tables only, so Supabase's defaults for new sequences and functions
in `public` remain. With the Data API off this is harmless; it is an open item
for a later migration.

If `ok` is `false`, do not start the worker. Paste the JSON.

## Step 4: first worker start on the empty database

The worker's settlement variables are validated at startup but are not used until
a slot exists. The empty staging database has none, so use these non-secret
placeholders. Do not put a real YouTube credential or a real token key into this
shell. The key below is the public test key from the repository and must never
protect a real token.

```powershell
$env:YOUTUBE_CLIENT_ID = "staging-placeholder"
$env:YOUTUBE_CLIENT_SECRET = "staging-placeholder"
$env:YOUTUBE_REDIRECT_URI = "https://staging.invalid/auth/youtube"
$env:YOUTUBE_TOKEN_ENCRYPTION_KEY = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="
pnpm --filter worker start
```

Expect JSON log lines, one of which is `worker started` with `schema: pgboss` and
`poolMax: 4`. A startup failure exits with a single line and no stack: exit 2 is
a configuration problem (see the table in `docs/runbooks/worker.md`), exit 1 is a
connection or privilege problem.

Let it run for at least 16 minutes so every queue fires once. Expect `job finished`
lines for the sweeps and the invite expiry, and no `job failed`, `job dead-lettered`
or `pg-boss error` lines. Stop it with Ctrl+C. Expect `shutdown started` followed by
`worker stopped`, and exit code 0.

## Step 5: audit again now that pgboss exists

Run the same query in the SQL Editor. Expect: `ok` is `true`;
`pgboss_schema_present` is `true`; `schemas.pgboss.api_role_access` shows `usage:
false` and `create: false` for both roles.

Expected additional warnings: `rls_disabled_outside_public` for the `pgboss`
tables, because pg-boss creates its own tables without row-level security. That is
harmless while neither API role has any access to the schema.

If `problems` is not empty, or either role has `usage: true` on `pgboss`, paste the
JSON and stop.

## Step 6: clean up

```powershell
Remove-Item Env:DATABASE_URL, Env:YOUTUBE_CLIENT_ID, Env:YOUTUBE_CLIENT_SECRET, Env:YOUTUBE_REDIRECT_URI, Env:YOUTUBE_TOKEN_ENCRYPTION_KEY -ErrorAction SilentlyContinue
'DIRECT_URL','DATABASE_URL','TEST_DATABASE_URL','RUN_DB_TESTS','YOUTUBE_CLIENT_ID','YOUTUBE_CLIENT_SECRET','YOUTUBE_REDIRECT_URI','YOUTUBE_TOKEN_ENCRYPTION_KEY' | ForEach-Object { if (Test-Path "Env:$_") { "SET: $_" } }
Set-Clipboard -Value " "
```

Expect no `SET:` lines. Close the shell.

## What staging is not

- It is not production and has no backups.
- It never holds real credentials, real tokens or live payment keys.
- Passing these steps does not satisfy the pre-deploy checklist in
  `docs/runbooks/worker.md`; production is a separate project with its own
  review.
