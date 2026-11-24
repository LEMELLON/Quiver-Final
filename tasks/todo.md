# Quiver-Final Execution Tracker

## Step 0 — Distributed Supabase Setup (Done)
- [x] Project 1 (`quiver-app`, `nscwqfohvgsskognybyi`) live, migrations `0001`–`0005` pushed, `embed-and-sync-dw` deployed.
- [x] Project 2 (`quiver-admin-dw`, `xankcilgsjtkupamjjzs`) live, migrations `0001`–`0004` pushed, `public`/`dw`/`admin_ops` exposed, `.env.local` configured.

## M1 — Foundation, `@quiver/db`, Auth & FF2 LMS Core
- [x] Root monorepo files (`package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `vitest.config.ts`) & `docs/plans/2026-11-24-m1-m6.md`
- [x] Generated DB types in `packages/db/src/` & migration `0005_members_and_storage.sql`
- [x] `db-architect`: Finish `packages/db` (Zod 4 schemas, RBAC helpers, Operational & Warehouse `@supabase/ssr` client helpers)
- [x] `web-builder`: Build `apps/web` (Auth signup/login/logout/callback, `proxy.ts`, `/repo`, `/repo/subjects/[id]` CRUD + member invite UI)
- [x] `admin-dw-builder`: Build `apps/admin` (isolated admin login gated by `admin_ops.is_platform_admin()`)
- [x] `test-architect` + `reviewer-auditor`: `pnpm install`, add M1 unit tests, run `pnpm typecheck && pnpm lint && pnpm test`, audit diff
- [x] Orchestrator: Run `/ponytail-review` and commit `feat(m1): monorepo, db, auth, and lms repo core`

## M2 — Document Ingestion, `pgvector` Hybrid RAG & Cloud DeepSeek + BYOK
- [x] `ai-ingest-engineer`: Build `packages/doc-ingest` (adapt 5 reference wrappers, PPTX text/media, TXT/MD, offset chunker) & `packages/ai-aqg` (Cloud DeepSeek + BYOK, `<think>` strip, in-place blanking, NLP vars, `concept_senses`, `aqg_runs`)
- [x] `db-architect` + `web-builder` (parallel): Add edge `embed_query` action + upload flow + `/api/aqg` route
- [x] `test-architect` + `reviewer-auditor` -> `/ponytail-review` -> commit `feat(m2): doc-ingest, rag, and deepseek aqg`

## M3 — FF1 AI-Assisted Quiz Maker (`/maker/[quizId]`)
- [ ] `db-architect` + `web-builder`: Editor-only key read RPC + 2-pane Google Forms editor (`@dnd-kit` sections/cards, 3-slot `<mark>` source pane, 5 question types, Duplicate-as)
- [ ] GATE (from M2 review): sanitize `source_pages.formatted_html` with DOMPurify on READ before rendering (stored HTML is only client-sanitized)
- [ ] `test-architect` + `reviewer-auditor` -> `/ponytail-review` -> commit `feat(m3): quiz maker two-pane editor`

## M4 — FF4 Multi-Mode Quiz Taker & FF2 Teaching Assistant
- [ ] `db-architect` + `web-builder`: Hardening migration + `/taker/[quizId]` (Normal, Tiered, Kahoot solo, Flashcards, v2 JSON) + `/live/[pin]` Realtime + TA panel on subject page
- [ ] GATE (from M2 review): viewers/takers must not read `questions.target_term`, `answer_snippet`, `source_snippet` via PostgREST (answers leak); expose a safe view/RPC for taker mode
- [ ] `test-architect` + `reviewer-auditor` -> `/ponytail-review` -> commit `feat(m4): multi-mode taker, live kahoot, and teaching assistant`

## M5 — FF3 Canva-Style Reviewer & QR Printable Exams
- [ ] `web-builder` + `ai-ingest-engineer`: `/reviewer/[id]` asset tray + multi-page canvas (copy-on-write `override_payload`), AI layout/diagram suggest, flashcard sheet, QR exam + `jsQR` scanner
- [ ] `test-architect` + `reviewer-auditor` -> `/ponytail-review` -> commit `feat(m5): reviewer canvas and qr printable exams`

## M6 — FF5 Isolated Admin App, Data Warehouse Sync & Final Audit
- [ ] `admin-dw-builder` + `db-architect`: `/api/dw/ingest` + `sync_dw` enrichment + dashboards (`v_top_features`, `v_learner_velocity`, `v_aqg_version_progress`) + AQG Inspector + Vercel configs
- [ ] `test-architect` + `reviewer-auditor` -> `/ponytail-audit` -> commit `feat(m6): isolated admin portal and warehouse analytics`
