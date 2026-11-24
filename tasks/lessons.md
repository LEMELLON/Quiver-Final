# Quiver-Final Lessons Learned

## Lesson: Supabase CLI expects `supabase/` subfolder under `--workdir`
- **Trigger:** `supabase db push --workdir supabase/operational` found zero migrations when files were placed directly in `supabase/operational/migrations/`.
- **Rule:** Keep each project's `config.toml`, `migrations/`, and `functions/` inside `supabase/<project>/supabase/`, and always pass `--remote` when pushing to hosted projects.
- **Added:** 2026-11-24

## Lesson: Match `config.toml` `db.major_version` to hosted Postgres (17)
- **Trigger:** Hosted Supabase projects run Postgres 17, so `db.major_version = 15` risked altering project config on `config push`.
- **Rule:** Keep `major_version = 17` in both `supabase/operational/supabase/config.toml` and `supabase/warehouse/supabase/config.toml`.
- **Added:** 2026-11-24

## Lesson: Pin TypeScript to `6.0` for `typescript-eslint` compatibility
- **Trigger:** `typescript-eslint` does not yet support TypeScript 7.
- **Rule:** Keep `typescript` pinned to `6.0` in root `package.json` until `typescript-eslint` adds TS 7 support.
- **Added:** 2026-11-24

## Lesson: Redirect sanitizers must reject all control characters
- **Trigger:** M1 review found `safeNext` allowed `/%09/evil.com`; browsers strip tabs, yielding `//evil.com` (open redirect).
- **Rule:** Reject `[\\x00-\x1f\x7f]` and anything not starting with a single `/`; keep a test case per bypass.
- **Added:** 2026-11-24

## Lesson: Guard `::uuid` casts in storage RLS by bucket
- **Trigger:** `(storage.foldername(name))[1]::uuid` can be evaluated for other buckets (no AND short-circuit guarantee) and raise 22P02.
- **Rule:** Wrap bucket-specific casts in `CASE WHEN bucket_id = '<bucket>' THEN ... ELSE false END`.
- **Added:** 2026-11-24

## Lesson: Server Components cannot sign users out
- **Trigger:** `signOut()` in an admin layout silently failed to clear cookies.
- **Rule:** Do session mutations in server actions/route handlers; layouts only read and redirect.
- **Added:** 2026-11-24

## Accepted risk: member invite reveals whether an email is registered
- `upsert_subject_member` errors for unknown emails, so any user (by creating their own subject) can probe registration. Accepted for the $0 college scope; revisit with invite tokens if this goes public.
