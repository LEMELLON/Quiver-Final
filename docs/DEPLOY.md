# Deployment ($0: two Vercel Free projects + two Supabase Free projects)

`apps/web` and `apps/admin` are deployed as **two separate Vercel projects** from the same GitHub repo. They never share env vars, sessions, or databases (CLAUDE.md section 4.2). Prerequisite: Supabase setup is done ([SUPABASE_SETUP.md](SUPABASE_SETUP.md) Steps 1-2).

## 1. Deploy `apps/admin` first (its URL is needed by the Edge Function)
1. Vercel -> **Add New -> Project** -> import the repo.
2. **Root Directory**: `apps/admin`. Keep "Include source files outside of the Root Directory" enabled (needed for `packages/db`). There is no framework (vanilla HTML/CSS/JS); `apps/admin/vercel.json` pins `"framework": null`. Vercel detects pnpm from `packageManager` in the root `package.json` and the root lockfile.
3. **Environment Variables** (Project 2 only):
   - `NEXT_PUBLIC_ADMIN_SUPABASE_URL`
   - `NEXT_PUBLIC_ADMIN_SUPABASE_ANON_KEY`
   - `ADMIN_SUPABASE_SERVICE_ROLE_KEY` (server-only; never prefix with `NEXT_PUBLIC_`)
   - `DW_SYNC_SHARED_SECRET` (same value as in the Edge Function and GitHub)
   - `ADMIN_BRIDGE_URL` (Project 1 `admin-bridge` Edge Function URL; `/api/admin-bridge` returns 500 "not configured" without it)
4. Deploy. Note the domain, e.g. `https://quiver-admin.vercel.app`.

## 2. Deploy `apps/web`
1. Add a second Vercel project from the same repo with **Root Directory** `apps/web` (uses `apps/web/vercel.json`).
2. **Environment Variables** (Project 1 + AI only; no admin or warehouse vars):
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`: not needed, no web code uses it. Keep Project 1's service key out of Vercel.
   - AI vars as in `.env.example` (`AI_PROVIDER_DEFAULT`, `AI_BASE_URL`, `AI_API_KEY`, `AI_DEFAULT_MODEL`, `AI_FALLBACK_*`)
   - `NEXT_PUBLIC_WEB_URL=https://<web-domain>`
3. Deploy and note the web domain.

(Alternative: Cloudflare Pages Free also works for either app, but Vercel is the documented path.)

## 3. Point the Edge Function at the admin ingest route
```powershell
npx supabase secrets set --remote=nscwqfohvgsskognybyi --yes "WAREHOUSE_INGEST_URL=https://<admin-domain>/api/dw/ingest"
```
`DW_SYNC_SHARED_SECRET` and `DW_ANON_SALT` must already be set there (SUPABASE_SETUP Step 2).

## 4. Allow the web domain in Supabase Auth (Project 1)
Edit `supabase/operational/supabase/config.toml`:
```toml
site_url = "https://<web-domain>"
additional_redirect_urls = ["http://localhost:3000/auth/callback", "https://<web-domain>/auth/callback"]
```
Then `npx supabase config push --workdir supabase/operational --yes`, or set the same in Dashboard -> Authentication -> URL Configuration.

## 5. GitHub repo secrets (Settings -> Secrets and variables -> Actions)
`SUPABASE_OP_URL`, `SUPABASE_OP_ANON_KEY`, `SUPABASE_DW_URL`, `SUPABASE_DW_ANON_KEY`, `DW_SYNC_SHARED_SECRET`.
They power `.github/workflows/supabase-keepalive.yml` (every 3 days) and `.github/workflows/dw-sync.yml` (every 6 hours; also runnable via **Run workflow**), which calls the Edge Function `sync_dw`, which POSTs to `/api/dw/ingest`.

## 6. First admin user
Create it in Project 2 as described in [SUPABASE_SETUP.md Step 3](SUPABASE_SETUP.md#step-3-create-your-first-admin-user-project-2), then log in at `https://<admin-domain>/login`.

## 7. Smoke test
- `curl -i -X POST https://<admin-domain>/api/dw/ingest` -> `401`.
- Run **Data Warehouse Sync** in the Actions tab, then check "Sync status" on the admin dashboard.

## 8. Removing the sample subject
Run `supabase/operational/supabase/remove_sample_subject.sql` in the Project 1 SQL editor (deletes the seeded "Computer Systems Security (Sample)" subject and stops new users auto-joining it).
