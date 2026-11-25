# Quiver-Final — Claude Code Operating Manual

## 1. Mandatory Agentic Orchestrator Workflow
**The main chat is the Coordinator (`orchestrator`) ONLY.** Never write multi-file feature code in `apps/` or `packages/` inline in the main context.
- Maintain `tasks/todo.md` (progress) and `tasks/lessons.md` (patterns learned from fixes).
- Delegate every implementation, test, and review slice to `.claude/agents/`, parallelizing independent subagents in the same turn:

| Milestone | Parallel Worker Subagents | Gate Subagents (Before Commit) |
| :--- | :--- | :--- |
| **M1** Foundation & LMS | `db-architect` (`packages/db`) -> `web-builder` (`apps/web`) + `admin-dw-builder` (`apps/admin`) | `test-architect` + `reviewer-auditor` |
| **M2** Ingest, RAG & DeepSeek | `ai-ingest-engineer` (`packages/doc-ingest`, `packages/ai-aqg`) + `db-architect` (edge `embed_query`) + `web-builder` (`apps/web/api/aqg.js`) | `test-architect` + `reviewer-auditor` |
| **M3** FF1 Quiz Maker | `web-builder` (`maker.html?quizId=`) + `db-architect` (editor key RPCs) | `test-architect` + `reviewer-auditor` |
| **M4** FF4 Taker & FF2 TA | `web-builder` (`taker.html?quizId=`, TA panel) + `db-architect` (hardening migration) | `test-architect` + `reviewer-auditor` |
| **M5** FF3 Reviewer & QR | `web-builder` (`reviewer.html?reviewerId=`, print/QR scanner `scan.html`) + `ai-ingest-engineer` (diagram/layout suggest) | `test-architect` + `reviewer-auditor` |
| **M6** FF5 Admin & DW | `admin-dw-builder` (`apps/admin/api/dw/ingest.js`, dashboards, AQG inspector, Vercel) + `db-architect` (`sync_dw`) | `test-architect` + `reviewer-auditor` |
| **M7** Scope Cut & Taker Rework | `db-architect` (0018 levels/live drop, 0019 sample subject) + `web-builder` (`taker.html` lessons/levels/stats) | `test-architect` + `reviewer-auditor` |

- On any failure, invoke `debugger` and record the lesson in `tasks/lessons.md`.

## 2. Ponytail-First Discipline (Mandatory)
Apply Ponytail's ladder before creating any file, helper, or dependency:
1. **YAGNI** -> 2. **Reuse** (`packages/`, `apps/`, `supabase/`) -> 3. **Stdlib/Native** -> 4. **Installed Dep -> Minimal Code**.
Run `/ponytail-review` at every milestone gate before committing, and `/ponytail-audit` after M6.

## 3. Token & Context Hygiene
- **NEVER** read, open, or copy files from the old prototype repo (`PersonalStuff/.../Quiver`). Everything worth keeping is in `docs/QUIVER_SPEC.md`, `packages/doc-ingest/reference/`, and `supabase/`.
- Load `.claude/skills/` only as needed: `writing-plans`, `executing-plans`, `ui-design`, `skimmable`, `security-best-practices`, `llm-evaluation`, `systematic-debugging`, `agent-browser`, `github-actions-templates`, `babysit-pr`.

## 4. Tooling & Review Integrations
- **Playwright MCP (`.mcp.json`)**: `test-architect` uses `@playwright/mcp` (`--isolated`) to verify rendered UI routes, console errors, and interactive flows locally.
- **Greptile (`greptile.json` + `babysit-pr`)**: Configured with `effort: "base"` and `autoReview: ["open"]` (1 review per milestone PR = ~6/month, well inside the 50 free monthly credits).

## 5. Hard Architectural & $0 Free-Tier Invariants
1. **Zero-Cost College Project**: Strictly $0 free tiers (2 Supabase Free projects, Vercel/Cloudflare Pages Free, NVIDIA NIM / OpenRouter `:free` Cloud DeepSeek + BYOK, Supabase Edge Function `gte-small` free embeddings). No paid APIs or PC self-hosting.
2. **Distributed 2-Project Supabase Isolation**: `apps/web` talks ONLY to Project 1 (`supabase/operational/`); `apps/admin` talks ONLY to Project 2 (`supabase/warehouse/`). Cross-DB sync runs strictly via `embed-and-sync-dw` with `DW_SYNC_SHARED_SECRET`.
3. **Server-Side Answer Keys**: Graded modes never ship `correct_answer_index` / `correct_answer_indices` to clients (exception: Exam Level 1 Practice deliberately orders the correct choice first and never affects mastery); grading uses `public.grade_attempt()` RPC (`quiz_secrets.variant_answer_keys`).
4. **Copy-on-Write Reviewer**: `reviewer_elements` stores `source_question_id` + `override_payload`. Editing in FF3 **NEVER** mutates `questions` or `question_variants`.
5. **FF1/FF6 Correctness & Tests**: In-place blanking (`"The Dog is white"` -> `"The ___ is white"`), polysemy `concept_senses`, explicit BYOK provider selection (never guess from `sk-`), and 100% mocked `fetch`/Supabase in automated tests.
