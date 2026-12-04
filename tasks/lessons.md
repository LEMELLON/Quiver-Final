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

## Lesson: Multi-table saves need one transactional RPC
- **Trigger:** M3 maker saved question, variant and answer key in 3 sequential client writes; a mid-way failure left half-saved rows.
- **Rule:** When one user action writes several rows that must agree, wrap them in a single plpgsql RPC (SECURITY INVOKER so RLS still applies; call DEFINER helpers inside).
- **Added:** 2026-11-24

## Lesson: Count metered AI calls before making them
- **Trigger:** `/api/aqg/assist` only logged `aqg_runs` after success, so failures and parallel bursts bypassed the hourly quota.
- **Rule:** Insert the metering row first (fail closed if it can't be written), then update its status.
- **Added:** 2026-11-24

## Lesson: Edge Functions must act as the caller, not service role, unless secret-gated
- **Trigger:** `embed` used service role with an optional `sourceId`, letting any anon-key holder embed every subject's chunks.
- **Rule:** Build a per-request client from the caller's `Authorization` header; reserve service role for secret-authenticated server-to-server actions (`sync_dw`).
- **Added:** 2026-11-24

## Lesson: Sanitizer configs must block remote-loading tags, not just scripts
- **Trigger:** DOMPurify's html profile still allowed remote `<img>`, `<video>` etc. (tracking pixels from a malicious DOCX).
- **Rule:** Keep only `data:image/` images and forbid media/embed tags in stored-document HTML.
- **Added:** 2026-11-24

## Lesson: Edge Functions called from browsers must answer OPTIONS with CORS headers before parsing the body
- **Trigger:** `supabase.functions.invoke` failed ("Failed to send a request to the Edge Function"): the preflight `OPTIONS` hit `await req.json()` on an empty body, threw, and returned 500 with no CORS headers.
- **Rule:** Handle `OPTIONS` first with `corsHeaders`, and attach `corsHeaders` to every response (200/400/401/405/500).
- **Added:** 2026-11-24

## Lesson: Server-side grading must take mode from the session, not the caller
- **Trigger:** `grade_attempt` trusted `p_mode`/`p_exam_level`, so a client could claim "Exam Level 1" to dodge mastery effects, and had no one-attempt-per-question guard (skip to see the answer snippet, then regrade).
- **Rule:** Derive rigor from the stored session row; enforce uniqueness with an index; keep definer RPCs the only writers (revoke table writes).
- **Added:** 2026-11-24

## Lesson: Owner shortcuts in RLS outlive membership
- **Trigger:** `reviewers_rw` allowed `auth.uid() = owner_id` without a subject-role check, so anyone could create reviewers in foreign subjects and removed creators kept answer-bearing snapshots.
- **Rule:** Subject-scoped rows must always require `has_subject_role`; `owner_id = auth.uid()` is an extra INSERT condition, never an alternative.
- **Added:** 2026-11-24

## Lesson: Async media setup needs a cancellation token
- **Trigger:** Scanner assigned the camera stream after `await getUserMedia`, so Stop/unmount during the await left the camera on.
- **Rule:** Bump a run counter on stop and re-check it after every await; release resources acquired by a stale run.
- **Added:** 2026-11-24

## Lesson: Mocked Supabase tests must assert exact column sets
- **Trigger:** `{ ...r, prompt_template_version: undefined }` passed mocked tests, but supabase-js sends every `Object.keys` entry as `columns=`, so PostgREST returned PGRST204 and every batch with aqgRuns 500'd.
- **Rule:** PostgREST rejects unknown keys even when undefined. Pick explicit columns per upsert, and make fake clients assert exact key sets per table.
- **Added:** 2026-11-24

## Lesson: Don't assume dynamic route params are decoded
- **Trigger:** Next 16 left `%3A` encoded in `/aqg/[version]`, so the page queried the encoded string and found nothing.
- **Rule:** Decode once with try/catch (`parseVersionParam`), notFound on failure, and re-encode when building links.
- **Added:** 2026-11-24

## Lesson: Lint config must follow the framework swap
- **Trigger:** Apps moved from Next to vanilla JS, but root `eslint.config.mjs` still extended `eslint-config-next`, so `eslint .` crashed resolving `next/dist/compiled/babel/eslint-parser`.
- **Rule:** When removing a framework, drop its ESLint preset in the same change and declare the replacement plugins (`@eslint/js`, `typescript-eslint`, `globals`) explicitly; pnpm doesn't expose transitive deps.
- **Added:** 2026-11-25

## Lesson: Shared "everyone is a member" subjects turn member-visibility rules into a user directory
- **Trigger:** The sample subject enrolled every user as viewer; `list_subject_members`, `subject_members_select`, and `profiles_select_comember` let viewers see co-members, so any user could list all emails.
- **Rule:** Before mass-enrolling users into one row, re-check every policy/RPC that keys visibility on co-membership; restrict member enumeration for that row to owners/editors.
- **Added:** 2026-11-25

## Lesson: Client/server request shapes and BYOK routing must be contract-tested
- **Trigger:** Maker AQG sent `query`/`apiKey`/optional `sourceId`, but `/api/aqg` read `topic`/`byok` and required a UUID `sourceId` (400). BYOK keys were also posted to the server's `AI_BASE_URL` regardless of the selected provider. Separately, the server `AI_API_KEY` got `{"error":"Request path cannot be relayed"}` from openrouter.ai for every model (key/account-level, not URL).
- **Rule:** Never offer a UI option the endpoint can't serve (retrieval RPC is per-source). Resolve provider base URL from the explicit provider choice (`apps/web/api/_ai.js`), prefix provider host in 502 messages, and test handler validation with mocked supabase-js.
- **Added:** 2026-11-25

## Lesson: Tesseract.js v6/v7 omits `blocks`/`lines`/`words` unless `{ blocks: true }` is passed
- **Trigger:** In `tesseract.js@7.0.0`, `defaultOutput.blocks` is `false` and top-level `result.data.words`/`lines` are `undefined`, so layout reconstruction silently falls back to flat `data.text`.
- **Rule:** Always call `worker.recognize(source, undefined, { blocks: true })` and traverse `blocks -> paragraphs -> lines -> words` with a v5 `data.lines` fallback.
- **Added:** 2026-11-27

## Lesson: Multiline `2b` Card-style header pairing floods cross-corpus AQG with invalid `"___: Title"` items
- **Trigger:** `2b. Card-style` produced 115/172 `"___: "` items in the 39-source `v6` audit (pairing slide headings, tables, and sibling bullets) and 5/6 garbage `definition` items on `1Database Security.pdf` with 0 entering Cap@20.
- **Rule:** Remove `2b` Card-style and rely on tightened inline `colonDashMatch`, `nested_3level` `isSubjectless`, and POS-gated prose extractors.
- **Added:** 2026-11-27
