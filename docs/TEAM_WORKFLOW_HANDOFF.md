# Quiver-Final — Multi-Branch & Dual-Database Team Workflow Handoff

> **Purpose:** Enable **Track A (AQG / Qwen / OCR / Maker)** and **Track B (Operational DB / Data Warehouse / Admin)** to develop in parallel on `Quiver-Final` with zero merge conflicts, zero live-database desyncs, and deterministic production rollouts.

---

## 1. Quick-Start & Current Repo State

- **GitHub Repo:** `https://github.com/LEMELLON/Quiver-Final.git`
- **Active Integration Branch:** `feat/vanilla-html-platform` (synced base `39fef7a` — consolidated root `.gitignore`, removed `apps/web/.gitignore`, untracked `tools/aqg-benchmark/tmp/`)
- **Production Release Branch:** `main` (updated only via PR from `feat/vanilla-html-platform` after post-deploy smoke checks pass)
- **Stale Local Branches (Do NOT use):** Ignore `chore/gitignore-vercel-env` and `feat/instant-signup-superadmin-manage`. Always cut new branches from `feat/vanilla-html-platform`.

---

## 2. Multi-Branch Topology & Lifecycle

```mermaid
flowchart LR
  base["feat/vanilla-html-platform (Integration Base)"]
  trackA["feat/aqg-* (Track A: AQG / Qwen / OCR / Maker)"]
  trackB["feat/dw-db-* (Track B: DB / DW / Admin)"]
  hotfix["fix/* (Targeted Hotfixes)"]
  main["main (Verified Release)"]

  base -->|branch off| trackA
  base -->|branch off| trackB
  base -->|branch off| hotfix
  trackA -->|PR + CI + Greptile| base
  trackB -->|PR + CI + Greptile| base
  hotfix -->|PR + CI + Greptile| base
  base -->|Post-Deploy Smoke Test PR| main
```

### Branch Naming & Rules

| Branch Pattern | Owner | Purpose | Rules |
| :--- | :--- | :--- | :--- |
| `feat/vanilla-html-platform` | Shared | Integration branch for all active work | PRs only; never force-push |
| `feat/aqg-<slug>` | Track A | AQG, Qwen, OCR, Highlighting, Maker UI | Short-lived (merge every 1–3 days) |
| `feat/dw-<slug>` / `feat/db-<slug>` | Track B | Operational DB, Data Warehouse, Admin Portal | Short-lived (merge every 1–3 days) |
| `fix/<slug>` | Either | Isolated bug fixes | Cut from `feat/vanilla-html-platform` |
| `main` | Shared | Verified production snapshot | Release PR from `feat/vanilla-html-platform` only |

---

## 3. Day-0 Teammate Onboarding (GitHub Desktop + CLI)

### In GitHub Desktop
1. **Clone:** **File $\rightarrow$ Clone repository…** $\rightarrow$ `LEMELLON/Quiver-Final`.
2. **Select Integration Base:** Switch **Current branch** to `feat/vanilla-html-platform` and click **Fetch origin**.
3. **Create Your Track Branch:** Click **Branch $\rightarrow$ New branch…**, name it `feat/dw-db-pipeline` (based on `feat/vanilla-html-platform`), and click **Create branch**.
4. **Place `.env.local`:** Put the encrypted-shared `.env.local` in the repo root `Quiver-Final/.env.local` *(verified ignored by root `.gitignore`)*.
5. **Install & Verify:**
   ```powershell
   pnpm install
   pnpm typecheck
   pnpm lint
   pnpm test
   ```

### Equivalent CLI Setup
```powershell
git clone https://github.com/LEMELLON/Quiver-Final.git
cd Quiver-Final
git checkout feat/vanilla-html-platform
git pull origin feat/vanilla-html-platform
git checkout -b feat/dw-db-pipeline
pnpm install
pnpm typecheck; pnpm lint; pnpm test
```

---

## 4. Track Ownership Matrix (Red / Green / Yellow Zones)

### Track A — AQG / Qwen / OCR / Highlighting (Red Zone for Track B)
Track B **must not edit** these files:
- `apps/web/js/maker-engine/*` (`nl-aqg.js`, `scan-pipeline.js`, `prompt-builders.js`, `aqg-scorer.js`, `aqg-weights.js`, `wh-facet-aqg.js`, `variant-engine.js`, `ai-provider.js`, `field-sync.js`, `gpu-monitor.js`, `text-utils.js`)
- `apps/web/js/qwen-local.js`, `apps/web/js/qwen-worker.js`
- `apps/web/js/doc-ingest.js`, `apps/web/js/ocr-preprocess.js`, `apps/web/js/text-fixer.js`
- `apps/web/js/pages/maker.js`, `apps/web/js/maker-utils.js`, `apps/web/js/highlighter.js`, `apps/web/js/pdf-viewer.js`, `apps/web/js/pptx-viewer.js`, `apps/web/js/image-viewer.js`
- External benchmark/training repo: `quiver-aqg-bench/`

### Track B — Operational DB / Data Warehouse / Admin (Green Zone for Track B)
100% isolated from Track A (`apps/web/` never queries Project 2 directly):
- **Project 2 Data Warehouse Migrations:** `supabase/warehouse/supabase/migrations/` (`dw.*`, `admin_ops.*`, rollups, views `dw.v_top_features`, `dw.v_learner_velocity`, `dw.v_aqg_version_progress`, ingest RPCs)
- **Admin & DW Analytics App:** `apps/admin/` (`api/dw/ingest.js`, `api/admin-bridge.js`, `api/config.js`, `js/admin-dashboard.js`, `js/admin-manage.js`, `js/admin-supabase.js`, HTML/CSS)
- **Edge Functions:** `supabase/operational/supabase/functions/embed-and-sync-dw/index.ts` *(preserve `action: "embed"` and `"embed_query"` for RAG)* and `supabase/operational/supabase/functions/admin-bridge/index.ts`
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

## 5. Multi-Branch + Dual-Database Synchronization Playbook

> **Critical Hazard:** Git branches isolate source files — **they do NOT isolate live Supabase databases**. Running `npx supabase db push --remote` from an unmerged branch mutates live `quiver-app` (Project 1) or `quiver-admin-dw` (Project 2) for everyone and desyncs `supabase_migrations.schema_migrations`.

### 3-Tier Database Isolation Model

| Tier | Environment | Port / Target | When to Use |
| :--- | :--- | :--- | :--- |
| **Tier 1 (Recommended)** | Local Dual Supabase (Docker) | Operational: API `54321` / DB `54322`<br>Warehouse: API `54325` / DB `54326` | Daily dev & testing of migrations, RLS, Edge Functions, and DW ingest |
| **Tier 2 (No-Docker Fallback)** | Personal Supabase Free Sandbox | 2 free projects (`quiver-app-dev` + `quiver-dw-dev`) | Testing `--remote` pushes & Edge Functions without Docker |
| **Tier 3 (Merge-Gated Only)** | Shared Production (`quiver-app` + `quiver-admin-dw`) | Linked live project refs only after PR merge | Production rollout following Section 7 deploy order |

Ports are already separated in `supabase/operational/supabase/config.toml` (`54321`/`54322`) and `supabase/warehouse/supabase/config.toml` (`54325`/`54326`):
```powershell
# Tier 1 Local Operational DB (Project 1)
npx supabase start --workdir supabase/operational
npx supabase db reset --workdir supabase/operational

# Tier 1 Local Warehouse DB (Project 2)
npx supabase start --workdir supabase/warehouse
npx supabase db reset --workdir supabase/warehouse
```

### 5 Non-Negotiable DB & DW Invariants
1. **Append-Only Migrations:** Operational migrations MUST start at `0021_*.sql`+ (never edit `0001`–`0020`). Warehouse migrations MUST start at `0007_*.sql`+ (never edit `0001`–`0006`).
2. **Expand-then-Contract:** Phase 1 PR adds nullable/defaulted columns + backfill $\rightarrow$ Phase 2 PR updates app reads/writes $\rightarrow$ Phase 3 PR drops old columns later.
3. **`DW_ANON_SALT` Immutability:** Never rotate `DW_ANON_SALT` once live DW rows exist, or `sha256(user_id + salt)` breaks learner cohort joins across weeks.
4. **Atomic 4-File DW Contract:** Any change to the DW ingest payload (`attempts`, `events`, `subjects`, `aqgRuns`) MUST update all 4 files in the **same PR**:
   1. `supabase/operational/supabase/functions/embed-and-sync-dw/index.ts`
   2. `apps/admin/api/dw/ingest.js`
   3. `packages/db/src/schemas.ts`
   4. `supabase/warehouse/supabase/migrations/0007_*.sql` (+ `packages/db/src/warehouse.types.ts`)
5. **Preserve AQG $\rightarrow$ DW Telemetry Bridge:** `dw.fact_aqg_generations` and `dw.v_aqg_version_progress` read from Operational `aqg_runs` + `question_nlp_variables` via `embed-and-sync-dw`. Keep the expected fields (`aqg_run_id`, `generation_version`, `provider`, `model_id`, `prompt_template_version`, `nlp_variables_json`, `generated_count`, `verified_count`, `avg_teacher_edit_distance`, `acceptance_rate`, `downstream_student_accuracy`, `latency_ms`) compatible for Track A's upcoming live logging hook.

---

## 6. Daily Sync & Conflict Resolution Playbook

### Daily Sync Routine
- **GitHub Desktop:** **Fetch origin** $\rightarrow$ **Branch $\rightarrow$ Update from `feat/vanilla-html-platform`** $\rightarrow$ resolve any conflicts $\rightarrow$ **Push origin**.
- **CLI:**
  ```powershell
  git fetch origin
  git merge origin/feat/vanilla-html-platform
  ```

### 5 Conflict Resolution Recipes

| Conflict Scenario | Exact Fix |
| :--- | :--- |
| **1. Migration Number Collision** (both branches add `0021_*.sql`) | Keep the already-merged `0021_*.sql` untouched; rename your unmerged migration to `0022_*.sql`, then run `npx supabase db reset` locally. Never edit an already-pushed migration. |
| **2. Yellow-Zone Schema Drift** (column renamed or `CHECK` narrowed) | Revert the breaking rename/constraint on `feat/dw-*` and re-implement via **Expand-then-Contract** (add nullable/defaulted column first). |
| **3. DW Ingest Payload Mismatch** (`400 Invalid payload` during sync) | Ensure all 4 DW contract files match in the PR, and **always deploy `apps/admin` BEFORE deploying `embed-and-sync-dw`**. |
| **4. `pnpm-lock.yaml` / `package.json` Conflict** | Accept `origin/feat/vanilla-html-platform`'s `pnpm-lock.yaml` (`git checkout --theirs pnpm-lock.yaml`), then run `pnpm install` to regenerate cleanly. |
| **5. Vercel Dual-Project Deploy Behavior** | `apps/web` and `apps/admin` are separate Vercel projects. Unmerged PRs get isolated Vercel preview URLs without altering live production; only pushes to the linked production branch update live domains. |

---

## 7. PR Gate Checklist & Strict Production Release Sequence

### Pre-Merge PR Checklist
- [ ] Changes stay strictly inside your Track's Green/Red Zone (Yellow-Zone DB edits are Expand-only)
- [ ] `pnpm typecheck`, `pnpm lint`, and `pnpm test` all pass locally
- [ ] All new SQL migrations are append-only (`0021_*.sql`+ Op / `0007_*.sql`+ DW) and tested on Tier 1 Docker or Tier 2 Sandbox
- [ ] Any DW ingest payload change updates all 4 DW contract files in this PR
- [ ] Greptile PR review feedback addressed
- [ ] `git status` contains zero `.env*`, `.vercel/`, `.temp/`, or `tools/aqg-benchmark/tmp/` files

### Strict Production Deploy Order (After PR Merge to `feat/vanilla-html-platform`)
1. **Operational DB (Project 1):** `npx supabase db push --workdir supabase/operational --remote`
2. **Warehouse DB (Project 2):** `npx supabase db push --workdir supabase/warehouse --remote`
3. **Admin App (`apps/admin` on Vercel):** Deploy **before** the Edge Function so `/api/dw/ingest` accepts new fields first.
4. **Operational Edge Functions:**
   ```powershell
   npx supabase functions deploy embed-and-sync-dw --workdir supabase/operational
   npx supabase functions deploy admin-bridge --workdir supabase/operational
   ```
5. **Web App (`apps/web` on Vercel):** Deploy after Operational DB & Edge Functions are live.

### Post-Deploy Smoke Checks
- `POST https://<admin-domain>/api/dw/ingest` without auth returns `401`.
- Trigger **Data Warehouse Sync** (`.github/workflows/dw-sync.yml`) in GitHub Actions $\rightarrow$ succeeds and updates `admin_ops.dw_sync_watermarks`.
- Verify live Maker `save_question` and Taker `grade_attempt` flows on `apps/web`, then open the release PR `feat/vanilla-html-platform` $\rightarrow$ `main`.

---

## 8. Copy-Paste AI Coding Agent Guardrails

### For Track B (Teammate's DB / DW / Admin AI Sessions)
```text
SESSION GUARDRAIL (TRACK B — DB / DW / ADMIN):
- Branch: work ONLY on feat/dw-* or feat/db-* cut from feat/vanilla-html-platform.
- Allowed paths: supabase/warehouse/**, apps/admin/**, packages/db/**, supabase/operational/supabase/functions/**, and new append-only migrations (0021_*.sql+) in supabase/operational/supabase/migrations/.
- FORBIDDEN paths: do NOT modify apps/web/js/maker-engine/*, apps/web/js/qwen-*, apps/web/js/doc-ingest.js, apps/web/js/ocr-preprocess.js, apps/web/js/text-fixer.js, apps/web/js/pages/maker.js, or apps/web/js/highlighter.js.
- Yellow-Zone Operational tables (sources, source_pages, source_chunks, quizzes, quiz_sections, questions, question_variants, quiz_secrets.variant_answer_keys, standalone_highlights, feature_event_outbox, aqg_runs, question_nlp_variables) and RPCs (save_question, get_quiz_answer_keys, reorder_quiz) are EXPAND-ONLY (nullable/defaulted additions only).
- NEVER run `supabase db push --remote` or `functions deploy` against live Prod from an unmerged branch; test against Tier 1 local Docker Supabase or Tier 2 personal sandbox only.
```

### For Track A (AQG / Qwen / OCR / Maker AI Sessions)
```text
SESSION GUARDRAIL (TRACK A — AQG / QWEN / MAKER):
- Branch: work ONLY on feat/aqg-* (or feat/vanilla-html-platform) and isolated repo quiver-aqg-bench/.
- Allowed paths in Quiver-Final: apps/web/js/maker-engine/*, apps/web/js/qwen-*, apps/web/js/doc-ingest.js, apps/web/js/ocr-preprocess.js, apps/web/js/text-fixer.js, apps/web/js/pages/maker.js, apps/web/js/highlighter.js, apps/web/js/*-viewer.js, and related unit tests.
- FORBIDDEN without Track B coordination: do NOT edit supabase/warehouse/**, apps/admin/**, packages/db/**, or embed-and-sync-dw/index.ts.
```

---

## 9. Direct-Share Onboarding & Git-Ignored Files Reference

> **Security Rule:** Real keys and passwords are **never** stored in git or in this document. Share real values only via an encrypted channel (password manager / encrypted DM).

| Git-Ignored Item | Share Directly? | Notes |
| :--- | :--- | :--- |
| `.env.local` (Project 1 & 2 URLs, anon keys, `ADMIN_SUPABASE_SERVICE_ROLE_KEY`, `DW_SYNC_SHARED_SECRET`, `DW_ANON_SALT`, `ADMIN_BRIDGE_URL`) | **Yes (encrypted share)** | Copy structure from `.env.example`; ensure `ADMIN_BRIDGE_URL` is populated. |
| `SUPABASE_SERVICE_ROLE_KEY`, `OP_DB_PASSWORD`, `DW_DB_PASSWORD` | **Conditional** | Only if authorized for Tier 3 live `--remote` pushes. |
| `ADMIN_INITIAL_PASSWORD` | **No** | Create teammate's own Project 2 Auth user + `admin_ops.admin_users` row. |
| `VERCEL_OIDC_TOKEN`, `AI_API_KEY`, `AI_FALLBACK_API_KEY` | **No** | Personal session / AI keys; teammate uses their own if needed. |
| `.vercel/`, `apps/web/.vercel/`, `supabase/**/.temp/`, `.claude/settings.local.json` | **No** | Machine-local CLI state regenerated via `vercel link` / `supabase link`. |

**Out-of-Band Platform Invites:** GitHub Collaborator (`LEMELLON/Quiver-Final`), Supabase Org (or personal Tier 2 sandbox), optional Vercel Team (`quiver-admin` / `quiver-web`), and confirm GitHub Actions secrets (`SUPABASE_OP_URL`, `SUPABASE_OP_ANON_KEY`, `SUPABASE_DW_URL`, `SUPABASE_DW_ANON_KEY`, `DW_SYNC_SHARED_SECRET`).
