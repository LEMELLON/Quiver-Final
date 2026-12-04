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
- [x] `db-architect` + `web-builder`: Editor-only key read RPC + 2-pane Google Forms editor (`@dnd-kit` sections/cards, 3-slot `<mark>` source pane, 5 question types, Duplicate-as)
- [x] GATE (from M2 review): sanitize `source_pages.formatted_html` with DOMPurify on READ before rendering (stored HTML is only client-sanitized)
- [x] `test-architect` + `reviewer-auditor` -> `/ponytail-review` -> commit `feat(m3): quiz maker two-pane editor`

## M4 — FF4 Multi-Mode Quiz Taker & FF2 Teaching Assistant
- [x] `db-architect` + `web-builder`: Hardening migration + `/taker/[quizId]` (Normal, Tiered, Kahoot solo, Flashcards, v2 JSON) + `/live/[pin]` Realtime + TA panel on subject page
- [x] GATE (from M2 review): viewers/takers must not read `questions.target_term`, `answer_snippet`, `source_snippet` via PostgREST (answers leak); expose a safe view/RPC for taker mode
- [x] `test-architect` + `reviewer-auditor` -> `/ponytail-review` -> commit `feat(m4): multi-mode taker, live kahoot, and teaching assistant`

## M5 — FF3 Canva-Style Reviewer & QR Printable Exams
- [x] `web-builder` + `ai-ingest-engineer`: `/reviewer/[id]` asset tray + multi-page canvas (copy-on-write `override_payload`), AI layout/diagram suggest, flashcard sheet, QR exam + `jsQR` scanner
- [x] `test-architect` + `reviewer-auditor` -> `/ponytail-review` -> commit `feat(m5): reviewer canvas and qr printable exams`

## M6 — FF5 Isolated Admin App, Data Warehouse Sync & Final Audit
- [x] `admin-dw-builder` + `db-architect`: `/api/dw/ingest` + `sync_dw` enrichment + dashboards (`v_top_features`, `v_learner_velocity`, `v_aqg_version_progress`) + AQG Inspector + Vercel configs
- [x] `test-architect` + `reviewer-auditor` -> `/ponytail-audit` -> commit `feat(m6): isolated admin portal and warehouse analytics`

## M7 — Scope Cut: Taker Rework, Live Removal, DB Cleanup (2026-11-25)
Decisions (user): keep Lessons hub (lessons = quiz sections), Exam Levels L1–L4 with system-suggested level from mastery, per-question stats (server-backed), in-play elapsed timer; adjustable Kahoot solo timer; keep Quiver flashcards (server reveal + FSRS). CUT live multiplayer Kahoot + streak points. No offline-only features (Quiz Code, local JSON, localStorage).
Security: L1 "correct first" ordering done server-side; L1 sessions are practice (no mastery effect) — keys never shipped.
- [x] `db-architect`: removable sample subject seed (3 quizzes x 10 questions, fixed UUID, one-file removal) + migration dropping live_* tables/RPCs/realtime; level-aware taker RPC + suggested level + per-question stats RPC; check sync_dw/DW refs to live
- [x] `web-builder` A: taker.js — lessons hub, L1–L4 + suggestion, stats view, elapsed timer, adjustable Kahoot timer, no streak, use start_quiz_session/finish_session RPCs (fix 0011 permission bug)
- [x] `web-builder` B: delete live.html/live.js + nav/links; scan.js quiz_sessions → RPCs; remove top-level Quiz Maker entry (quizzes created only inside a subject)
- [x] `test-architect` + `reviewer-auditor` -> `/ponytail-review` -> update docs/QUIVER_SPEC.md FF4 -> commit `feat(m7): ...`
- [x] `debugger`: root `eslint .` broken (stale `eslint-config-next` after vanilla switch)

## M8 — Compromise NLP, Fix Text, OCR Hierarchy & AQG v7 (2026-11-27)
- [ ] `ai-ingest-engineer` (Slice A): Vendor standalone browser+Node ESM `compromise.mjs` (`< 1 MB`) into `apps/web/js/vendor/compromise.mjs` + ignore in `eslint.config.mjs`
- [ ] `ai-ingest-engineer` (Slice B): Upgrade `apps/web/js/text-fixer.js` (superscript Y-grouping, 10th-pct `baseX`, soft-hyphen, PUA bullets, safe boundary splits, protected lexicon DP splitter, multi-signal OCR noise filter, shared `reconstructOcrLayout`) + `apps/web/js/doc-ingest.js` & `quiver-aqg-bench/scripts/extract.mjs` (`<a:br/>` fix + Tesseract `{ blocks: true }`)
- [ ] `ai-ingest-engineer` (Slice C): Simplify & upgrade `apps/web/js/maker-engine/nl-aqg.js` + `wh-facet-aqg.js` (delete `2b` Card-style, tighten `colonDashMatch`/`isLeafFragment`/`acronym`/`TIER_C_VERBS_RE`/`heading_bullet`, `compromise` `.toInfinitive()` + `dateDash` verb gate + Tier C/D prose & POS gate)
- [ ] `test-architect`: Update `tests/nl-aqg.test.ts`, run `pnpm lint && pnpm typecheck && pnpm test`, `eval-nl-aqg.mjs` (`1Database Security.pdf` >=75% T1_CORE / >=90% Cap@20), re-extract corpus, run `v7-all39-cap20` + 39-agent logic audit
- [ ] `reviewer-auditor` -> Vercel deploy (`https://quiver-web-five.vercel.app`) -> live browser check (<=2 agents, UI only)
