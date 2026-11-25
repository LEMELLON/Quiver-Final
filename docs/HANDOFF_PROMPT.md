# Quiver-Final — Claude Code CLI Phased Handoff

## How to Start Your Session
```powershell
cd "D:\ProgramingProjects\SchoolStuff\3rd year Sem 1\CSS\Quiver-Final"
claude
```
Inside Claude Code CLI:
1. Activate Ponytail: `/ponytail`
2. Paste **one milestone at a time** below.
3. At the end of each milestone, run `/ponytail-review` and verify `typecheck`, `lint`, and tests pass before starting the next milestone.

---

## Milestone 1: Monorepo Scaffold, Auth, Distributed DB Clients & FF2 LMS Core
```text
Read CLAUDE.md, docs/QUIVER_SPEC.md, and supabase/operational/supabase/migrations/* + supabase/warehouse/supabase/migrations/*.
Load skills: writing-plans, executing-plans, security-best-practices.

Execute Milestone 1:
1. Initialize a clean pnpm + Turborepo TypeScript monorepo:
   - apps/web (Next.js App Router, Tailwind CSS, shadcn/ui)
   - apps/admin (Next.js App Router, Tailwind CSS, strictly isolated for Project 2)
   - packages/db (typed Supabase clients for Operational Project 1 and Warehouse Project 2, plus shared Zod schemas)
2. Implement Auth (signup/login/logout) in apps/web against Project 1 and strict admin login in apps/admin against Project 2 (admin_ops.is_platform_admin).
3. Build FF2 LMS Repository CRUD in apps/web (/repo, /repo/subjects/[subjectId]):
   - Create/list/manage Subjects, Topics, Quizzes, and Sources.
   - Member sharing UI (invite by email/user, assign owner/editor/viewer roles).
4. Add unit tests for Zod schemas and RBAC helpers, then run typecheck, lint, and tests.
Run /ponytail-review before finishing.
```

---

## Milestone 2: Document Ingestion, Free `pgvector` Hybrid RAG & Cloud DeepSeek + BYOK
```text
Load skills: writing-plans, executing-plans, security-best-practices, llm-evaluation.
Inspect packages/doc-ingest/reference/ (adapt these 5 audited wrappers—do not rewrite from scratch).

Execute Milestone 2:
1. Build packages/doc-ingest:
   - Wire PDF (quiver-pdf.ts), PPTX (quiver-zip.ts + slide XML text + embedded slide image extraction), DOCX (quiver-docx.ts + DOMPurify), XLSX/CSV (readXlsx.ts), OCR (quiver-ocr.ts), and TXT/MD.
   - Chunk extracted pages with exact (page_no, char_start, char_end) offsets into public.source_chunks and invoke Edge Function embed-and-sync-dw (action="embed") for free gte-small 384-dim embeddings.
2. Build packages/ai-aqg:
   - Server-side Next.js Route Handler / Edge proxy for default Cloud DeepSeek (NVIDIA NIM primary + OpenRouter :free fallback) plus optional BYOK override (explicit provider selector: nvidia-nim, openrouter, deepseek, gemini, openai, custom-https; never infer from sk- prefix).
   - Strip <think>...</think> blocks, enforce strict JSON schema validation, and implement deterministic substring/fuzzy containment verification.
   - Implement NLP variable extraction (subject_phrase, verb_predicate, object_complement, modifiers, entity_type, salience_score -> public.question_nlp_variables) and polysemy sense clustering (public.concept_senses).
   - Log every generation run to public.aqg_runs.
3. Add deterministic mocked-LLM unit tests for in-place blanking ("The Dog is white" -> "The ___ is white"), polysemy sense separation, and zip-bomb/DOCTYPE rejection.
Run /ponytail-review before finishing.
```

---

## Milestone 3: FF1 AI-Assisted Quiz Maker (Google Forms + 2-Pane Highlighted Source)
```text
Load skills: writing-plans, executing-plans, ui-design, skimmable.

Execute Milestone 3:
1. Build /maker/[quizId] in apps/web as a true 2-pane workspace with collapsible toolbars and resizable split:
   - Left Quiz Pane: Google-Forms-style vertical feed of draggable Sections (quiz_sections) and draggable Question Cards (@dnd-kit persisting sort_order) + searchable Quiz Outline Sidebar.
   - Right Unified Source Pane: Renders uploaded PDF/PPTX/DOCX/Images with overlaid 3-slot <mark> highlights (source, question, answer) and standalone highlights, synced bidirectionally with the Quiz Pane.
2. Support all 5 question types: mcq (default, supporting in-place "The ___ is white" and predicate stems), true_false (interrogative & declarative), checkbox, sentence, and situational.
3. Add 1-click "Duplicate as -> [Type]" (both instant offline template conversion and optional AI assist) and save answer keys via public.upsert_variant_answer_key() RPC (never expose keys to unauthorized viewers).
4. Add unit/component tests and verify in headless browser. Run /ponytail-review before finishing.
```

---

## Milestone 4: FF4 Multi-Mode Quiz Taker (Normal, Tiered, Kahoot Solo, Flashcards) & FF2 TA
```text
Load skills: writing-plans, executing-plans, ui-design, agent-browser.

Execute Milestone 4:
1. Build /taker/[quizId] mode hub in apps/web:
   - Normal Quiz (sectioned chronological quiz, review before submit, source-highlighted explanations).
   - Tiered Mastery Mode (Tier 1 -> 2 -> 3 & Exam Levels 1 -> 4).
   - Kahoot Solo (adjustable 5-60 s timer, default 20; points = 500 + 500 x speed). Live multiplayer (/live/[pin], Realtime, streak scoring) was removed in M7.
   - 3D Flashcards (active recall).
   - Wire all graded modes to public.grade_attempt() RPC (server-side grading + FSRS mastery update).
   - Support formatVersion: 2 JSON import/export compatibility.
2. Build FF2 Teaching Assistant panel on /repo/subjects/[subjectId]:
   - Tier-up recommendations, "Suggest Retire" mastered-question list, and automated study_schedule_items retake calendar.
3. Run tests and verify key flows with agent-browser. Run /ponytail-review before finishing.
```

---

## Milestone 5: FF3 Canva-Like Reviewer Maker & QR-Scannable Printable Exams
```text
Load skills: writing-plans, executing-plans, ui-design, skimmable.

Execute Milestone 5:
1. Build /reviewer/[reviewerId] in apps/web:
   - Left Asset Tray: Quiz questions, 3-slot keypoints, standalone_highlights, extracted source_figures diagrams, flashcards, text/shape blocks.
   - Right Canva-Style Multi-Page Canvas: Drag, resize, reorder z-index, and style reviewer_elements.
   - Strictly enforce copy-on-write: editing a dragged question updates only reviewer_elements.override_payload and NEVER mutates questions or question_variants.
2. Add AI Layout & Diagram Assistant (suggests relevant source_figures and grounded Mermaid diagrams).
3. Add Flashcard Sheet print view and QR-Scannable Printable Exam generator (printable_exams) + camera/upload QR answer-sheet scanner feeding scores back into FF2.
4. Add tests ensuring Reviewer edits never mutate source Quiz rows. Run /ponytail-review before finishing.
```

---

## Milestone 6: FF5 Isolated Admin App (`apps/admin`), Warehouse Sync & Final Audit
```text
Load skills: writing-plans, executing-plans, security-best-practices, llm-evaluation, agent-browser.

Execute Milestone 6:
1. Add Warehouse Ingest Route Handler in apps/admin (/api/dw/ingest) authenticated by DW_SYNC_SHARED_SECRET, upserting anonymized attempts, feature events, and aqg_runs into Project 2 dw.* tables and calling dw.refresh_learning_velocity().
2. Build apps/admin dashboards querying dw.v_top_features, dw.v_learner_velocity, and dw.v_aqg_version_progress + drill-down AQG Inspector (generation_version, context_excerpt, nlp_variables_json, edit distance, acceptance rate, student accuracy).
3. Add Vercel/Cloudflare Pages deployment configs for apps/web and apps/admin as separate projects.
4. Run full typecheck, lint, unit tests, E2E smoke suite, security audit (security-auditor), and /ponytail-audit.
```
