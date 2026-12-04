# Quiver-Final — Parallel Team Workflow, Branching & Database Handoff

> **Purpose:** Allow **Track A (AQG / Qwen / OCR / Maker)** and **Track B (Operational DB / Data Warehouse / Admin)** to ship simultaneously in `Quiver-Final` with zero merge conflicts, zero broken live databases, and a deterministic deployment sequence.

---

## 1. Parallel Tracks & Ownership Matrix (Red / Green / Yellow Zones)

### Track A — AQG / Qwen / OCR / Highlighting (Red Zone for Track B)
Owned by the AQG Lead. **Track B must NOT edit these files:**
- `apps/web/js/maker-engine/*` (`nl-aqg.js`, `scan-pipeline.js`, `prompt-builders.js`, `aqg-scorer.js`, `aqg-weights.js`, `wh-facet-aqg.js`, `variant-engine.js`, `ai-provider.js`, `field-sync.js`, `gpu-monitor.js`, `text-utils.js`)
- `apps/web/js/qwen-local.js`, `apps/web/js/qwen-worker.js`
- `apps/web/js/doc-ingest.js`, `apps/web/js/ocr-preprocess.js`, `apps/web/js/text-fixer.js`
- `apps/web/js/pages/maker.js`, `apps/web/js/maker-utils.js`, `apps/web/js/highlighter.js`, `apps/web/js/pdf-viewer.js`, `apps/web/js/pptx-viewer.js`, `apps/web/js/image-viewer.js`
- External benchmark/training lab (separate repo): `quiver-aqg-bench/`

### Track B — Operational DB / Data Warehouse / Admin (Green Zone for Track B)
Owned by the DB / DW Teammate. **100% isolated from Track A (`apps/web/` never queries Project 2 directly):**
- **Project 2 Data Warehouse Migrations:** `supabase/warehouse/supabase/migrations/` (`dw.*` star schema, `admin_ops.*`, rollups, views `dw.v_top_features`, `dw.v_learner_velocity`, `dw.v_aqg_version_progress`, ingest RPCs)
- **Admin & DW Analytics App:** `apps/admin/` (`api/dw/ingest.js`, `api/admin-bridge.js`, `api/config.js`, `js/admin-dashboard.js`, `js/admin-manage.js`, `js/admin-supabase.js`, HTML/CSS)
- **Edge Functions:** `supabase/operational/supabase/functions/embed-and-sync-dw/index.ts` *(preserve `action: "embed"` and `action: "embed_query"` for RAG)* and `supabase/operational/supabase/functions/admin-bridge/index.ts`
- **Shared DB Types & Schemas Package:** `packages/db/` (`warehouse.ts`, `operational.ts`, `schemas.ts`, `rbac.ts`) — `apps/web/js/` does not import `packages/db/` at runtime
- **Non-AQG Operational Tables (Project 1):** New additive migrations (`0021_*.sql`+), indexes, views, triggers, or RLS polish for `profiles`, `subjects`, `topics`, `quiz_sessions`, `question_attempts`, `user_question_mastery`, `study_schedule_items`, `reviewers`, `reviewer_elements`, `printable_exams`

### Yellow Zone — Shared Operational DB Contract (Expand-Only)
`apps/web/js/` reads and writes these **Project 1 (Operational)** tables and RPCs directly:

| Shared Object | Used By Track A | Safe for Track B (No Coordination Needed) | Breaking (Requires PR Review + Coordination) |
| :--- | :--- | :--- | :--- |
| `sources`, `source_pages`, `source_chunks` | `doc-ingest.js`, `maker.js` | Add nullable columns / defaults, indexes, views | Renaming/dropping columns, adding `NOT NULL` without `DEFAULT`, tightening owner RLS |
| `quizzes`, `quiz_sections`, `questions`, `question_variants`, `quiz_secrets.variant_answer_keys`, `standalone_highlights` | `maker.js` | Add nullable columns / defaults, indexes | Narrowing `CHECK` constraints (`variant_type`, `stem_style`, `tier`, `verification_status`) or dropping snippet columns (`source_page`, `target_term`, `source_snippet`, `question_snippet`, `answer_snippet`) |
| `save_question()`, `get_quiz_answer_keys()`, `reorder_quiz()` | `maker.js` RPCs | Internal query/perf optimizations | Changing parameter names, types, or removing defaults |
| `feature_event_outbox` | `supabase.js` (`logFeatureEvent`) | Add DW sync tracking columns / indexes | Breaking `INSERT (user_id, subject_id, event_name, route, payload)` |
| `aqg_runs`, `question_nlp_variables` | Future AQG $\rightarrow$ DW telemetry bridge | Nullable/defaulted columns & DW rollup views | Changing required columns (`generation_version`, `provider`, `model_id`, `prompt_template_version`, `generated_count`, `verified_count`) |

---

## 2. Workspace & Branching Pipeline (Git + GitHub Desktop)

```mermaid
flowchart LR
  base["feat/vanilla-html-platform (Integration Base)"]
  trackA["feat/aqg-next (Track A: AQG / Qwen / Web)"]
  trackB["feat/dw-db-pipeline (Track B: DB / DW / Admin)"]
  main["main (Verified Release)"]

  base -->|branch off| trackA
  base -->|branch off| trackB
  trackA -->|PR + CI checks| base
  trackB -->|PR + CI checks| base
  base -->|Post-deploy smoke test| main
```

### Daily Git Rules (CLI & GitHub Desktop)
1. **Never commit directly to each other's feature branch or `main`.**
   - Integration branch: `feat/vanilla-html-platform`
   - Track A branch: `feat/aqg-next`
   - Track B branch: `feat/dw-db-pipeline`
2. **Sync daily via Merge (do NOT force-push or rebase shared branches):**
   - **GitHub Desktop:** **Fetch origin** $\rightarrow$ **Branch $\rightarrow$ Update from `feat/vanilla-html-platform`** $\rightarrow$ resolve any conflicts $\rightarrow$ **Push origin**.
   - **CLI:**
     ```bash
     git fetch origin
     git merge origin/feat/vanilla-html-platform
     ```
3. **Root Shared Config Guard:** Do not edit `package.json`, `pnpm-lock.yaml`, `eslint.config.mjs`, or `.gitignore` without a quick heads-up to the other track.

---

## 3. Database & Data Warehouse Parallelization Strategy

> **Critical Hazard:** Git branches isolate source files — **they do NOT isolate live Supabase databases**. Running `supabase db push --remote` from an unmerged branch mutates live `quiver-app` (Project 1) or `quiver-admin-dw` (Project 2) for everyone and desyncs `supabase_migrations.schema_migrations`.

### 3-Tier Database Workflow

| Tier | Environment | Port / Target | When to Use |
| :--- | :--- | :--- | :--- |
| **Tier 1 (Recommended)** | Local Dual Supabase (Docker) | Operational: API `54321` / DB `54322`<br>Warehouse: API `54325` / DB `54326` | Daily development & testing of migrations, RLS, Edge Functions, and DW ingest |
| **Tier 2 (No-Docker Fallback)** | Teammate's Personal Supabase Free Sandbox | 2 free projects (`quiver-app-dev` + `quiver-dw-dev`) | Testing `--remote` pushes & Edge Functions in isolation without Docker |
| **Tier 3 (Merge-Gated Only)** | Shared Production (`quiver-app` + `quiver-admin-dw`) | Linked project refs only after PR merge | Production rollout following Section 4 deploy order |

#### Tier 1 Local Dual-Supabase Commands
Ports are already separated in `supabase/operational/supabase/config.toml` (`54321`/`54322`) and `supabase/warehouse/supabase/config.toml` (`54325`/`54326`):
```powershell
# Start / reset Operational DB (Project 1 local)
npx supabase start --workdir supabase/operational
npx supabase db reset --workdir supabase/operational

# Start / reset Warehouse DB (Project 2 local)
npx supabase start --workdir supabase/warehouse
npx supabase db reset --workdir supabase/warehouse
```

### Critical Database & ETL Invariants
1. **Append-Only Migrations:**
   - Operational migrations MUST start at `0021_*.sql`+ (never edit `0001`–`0020`).
   - Warehouse migrations MUST start at `0007_*.sql`+ (never edit `0001`–`0006`).
2. **Expand-then-Contract Schema Evolution:**
   - **Phase 1 (PR #1):** Add new nullable/defaulted column or new table + backfill. Old code keeps working.
   - **Phase 2 (PR #2):** Deploy application code reading/writing the new column.
   - **Phase 3 (PR #3):** Drop deprecated columns/constraints only after all live apps are updated.
3. **`DW_ANON_SALT` Immutability:**
   - Never rotate `DW_ANON_SALT` once production DW rows exist. `user_hash = sha256(user_id + salt)` joins learner activity across weeks; changing the salt splits learner history.
4. **Atomic 4-File DW Contract Rule:**
   Any change to the DW ingest payload (`attempts`, `events`, `subjects`, `aqgRuns`) MUST update all 4 files in the **same PR**:
   1. `supabase/operational/supabase/functions/embed-and-sync-dw/index.ts` (normalizers + batch payload)
   2. `apps/admin/api/dw/ingest.js` (`validatePayload` + DB inserts)
   3. `packages/db/src/schemas.ts` (`dwIngestSchema`)
   4. `supabase/warehouse/supabase/migrations/0007_*.sql` (+ `packages/db/src/warehouse.types.ts`)
5. **Future AQG $\rightarrow$ DW Telemetry Bridge:**
   `dw.fact_aqg_generations` and `dw.v_aqg_version_progress` read from Operational `aqg_runs` + `question_nlp_variables` via `embed-and-sync-dw`. Track B must preserve the expected fields (`aqg_run_id`, `generation_version`, `provider`, `model_id`, `prompt_template_version`, `nlp_variables_json`, `generated_count`, `verified_count`, `avg_teacher_edit_distance`, `acceptance_rate`, `downstream_student_accuracy`, `latency_ms`) so Track A can wire live logging cleanly later.

---

## 4. Clean Merge & Production Deployment Sequence

### Pre-Merge Gate (Run on Feature Branch)
```powershell
pnpm typecheck
pnpm lint
pnpm test
```

### Merge & Strict Production Deploy Order
Merge via GitHub Pull Request into `feat/vanilla-html-platform`, then deploy in this exact dependency order:
1. **Operational DB Migrations (Project 1):**
   ```powershell
   npx supabase db push --workdir supabase/operational --remote
   ```
2. **Warehouse DB Migrations (Project 2):**
   ```powershell
   npx supabase db push --workdir supabase/warehouse --remote
   ```
3. **Admin App (`apps/admin` on Vercel):** Deploy **before** the Edge Function so `/api/dw/ingest` accepts any new payload fields first.
4. **Operational Edge Functions (`embed-and-sync-dw`, `admin-bridge`):**
   ```powershell
   npx supabase functions deploy embed-and-sync-dw --workdir supabase/operational
   npx supabase functions deploy admin-bridge --workdir supabase/operational
   ```
5. **Web App (`apps/web` on Vercel):** Deploy after Operational DB & Edge Functions are live.

### Post-Deploy Smoke Checks
- `POST https://<admin-domain>/api/dw/ingest` without auth returns `401`.
- Trigger **Data Warehouse Sync** (`.github/workflows/dw-sync.yml`) in GitHub Actions $\rightarrow$ succeeds and updates `admin_ops.dw_sync_watermarks`.
- Verify Maker save flow (`save_question` RPC) and Quiz Taker grading (`grade_attempt` RPC) on the live web domain.
- Promote `feat/vanilla-html-platform` $\rightarrow$ `main` via PR once smoke checks pass.

---

## 5. Direct-Share Onboarding & Git-Ignored Files Reference

> **Security Rule:** Real keys and passwords are **never** stored in git or in this document. Use `.env.example` as the structural template and transfer real values only via an encrypted channel (password manager / encrypted DM).

| Git-Ignored Path / Key Group | Share Directly? | Notes |
| :--- | :--- | :--- |
| `.env.local` (Project 1 & 2 URLs, anon keys, `ADMIN_SUPABASE_SERVICE_ROLE_KEY`, `DW_SYNC_SHARED_SECRET`, `DW_ANON_SALT`, `ADMIN_BRIDGE_URL`) | **Yes (via encrypted share)** | Needed for local dev & DW sync testing. Ensure `ADMIN_BRIDGE_URL` is populated per `.env.example`. |
| `SUPABASE_SERVICE_ROLE_KEY`, `OP_DB_PASSWORD`, `DW_DB_PASSWORD` | **Conditional** | Share **only** if teammate is authorized to run `--remote` `supabase db push` / `functions deploy` against Prod. Prefer Tier 1 local Docker or Tier 2 personal sandbox first. |
| `ADMIN_INITIAL_PASSWORD` | **No — Create Personal Admin Row** | Instead of sharing an initial password, add teammate's own user to Project 2 Auth + `admin_ops.admin_users`. |
| `VERCEL_OIDC_TOKEN` (`.env.local`, `apps/web/.env.local`), `AI_API_KEY`, `AI_FALLBACK_API_KEY` | **No** | Personal session / API tokens; teammate generates their own (`vercel login` / own free NIM/OpenRouter key if needed). |
| `.vercel/`, `apps/web/.vercel/`, `supabase/**/.temp/`, `.claude/settings.local.json` | **No** | Machine-local CLI state; regenerated via `vercel link` and `npx supabase link`. |
