# Quiver — Distilled Platform Specification (FF1–FF6)

## 1. Cost & Hosting Constraints
- **$0 College Project**: Must run 100% on free tiers with **zero** PC self-hosting:
  - **Apps**: `apps/web` (Learner/Educator) and `apps/admin` (Strictly isolated Admin/DW Portal) deployed as two separate Vercel / Cloudflare Pages Free projects.
  - **Distributed DB**: 2 Supabase Free projects (`supabase/operational/` + `supabase/warehouse/`).
  - **Default Cloud AI**: DeepSeek via OpenAI-compatible free endpoints (**NVIDIA NIM** `https://integrate.api.nvidia.com/v1` or **OpenRouter `:free`** `https://openrouter.ai/api/v1`) proxied server-side, plus optional user **BYOK** (DeepSeek, OpenRouter, Gemini, Qwen, Custom HTTPS).
  - **Embeddings**: Built-in free `Supabase.ai.Session('gte-small')` (384-dim) inside `embed-and-sync-dw` Edge Function.

---

## 2. Feature Specifications

### FF1: AI-Assisted Quiz Maker (`maker.html?quizId=`; quizzes are created only inside a subject, no top-level Maker entry)
- **Hybrid UX**: Manual Google-Forms-style quiz building is primary; AI is an optional accelerator.
- **2-Pane Workspace** (collapsible toolbars + resizable split):
  1. **Quiz Pane**: Scrollable feed of **Sections** (titles, descriptions, drag-reorderable) + **Draggable Question Cards** (`@dnd-kit`, persisted `sort_order`; never auto-sort by `sourcePage`). Searchable outline sidebar showing section headers, stems, tier dots, verification badges, and type icons.
  2. **Unified Source Pane**: Renders uploaded user documents (PDF, PPTX + extracted slide figures, DOCX, XLSX, Images via OCR, TXT/MD) using the audited parsers in `packages/doc-ingest/reference/`. Overlays 3-slot `<mark>` highlights (`source_snippet`, `question_snippet`, `answer_snippet`) + standalone user `standalone_highlights` directly on the source view with click-to-jump sync.
- **Question Types & Defaulting**:
  - Default type: `mcq` (`choices` >= 2).
  - Supported types: `mcq`, `true_false`, `checkbox` (multi-select), `sentence` (short answer / keyphrase), `situational` (case/scenario).
  - **Exact In-Place Blanking**: `"The Dog is white"` + topic `"Dog"` -> `"The ___ is white"`. Also supports concise predicate stems (`"Mitochondria is the powerhouse of the cell"` -> `"Powerhouse of the cell"`).
  - **T/F Styles**: Support both interrogative (`"Is the Dog white?" -> True`) and declarative (`"Mitochondria is the powerhouse of the cell" -> True/False`).
  - **1-Click Duplicate Into Different Type**: Every card has `"Duplicate as -> [MCQ | True/False | Checkbox | Sentence | Situational]"`, working both offline (deterministic template conversion) and with optional AI distractor/scenario generation.
- **Strict Source-Only Grounding**: Zero web search. AI outputs are verified by deterministic substring/fuzzy matching against `source_pages.extracted_text` and marked `verified` / `unverified` / `unclassified`. Strip `<think>...</think>` blocks from reasoning models. Never infer provider solely from `sk-` prefix; never put BYOK keys in URL query params or unescaped DOM.

### FF2: LMS Repository & Teaching Assistant (`repo.html`)
- **Sample Subject**: A removable "Computer Systems Security (Sample)" subject (3 quizzes x 10 questions) ships by default; removal steps in `docs/DEPLOY.md` section 8.
- **Hierarchy & RBAC**: `Subject -> Topics -> Quizzes / Sources / Reviewers`. Roles (`owner`, `editor`, `viewer`) enforced by Supabase RLS (`has_subject_role()`).
- **Gaokao Tiered Mastery + FSRS Spaced Repetition**:
  - Tracks `question_attempts` (`mode`, `exam_level`, `tier`, `is_correct`, `time_ms`) into `user_question_mastery`.
  - Mode-rigor guard: Exam Level 1 familiarization never marks mastery or triggers retirement.
  - **Teaching Assistant Panel**:
    1. Suggests which tier (`Tier 1 -> 2 -> 3`) to advance to next.
    2. Recommends retiring/muting mastered questions (`suggest_retire = true` when `fsrs_reps >= 3 AND fsrs_stability >= 21`).
    3. Generates automated `study_schedule_items` (when to retake which Subject/Quiz/weak subset).

### FF3: Canva-Like Reviewer & QR Exam Maker (`reviewer.html?reviewerId=`, scanner `scan.html`)
- **Visual Multi-Page Canvas**: Left asset tray (Quiz questions, auto-highlighted keypoints, standalone highlights, flashcards, extracted `source_figures` diagrams, shapes/text) + Right draggable/resizable canvas (`reviewer_elements`).
- **Strict Copy-on-Write**: Dragging a question stores `source_question_id` + independent `override_payload` JSONB. Editing a question in Reviewer **NEVER** mutates `questions` or `question_variants`.
- **Outputs**:
  1. Study Reviewer / Cheat-Sheet (print-ready PDF).
  2. Flashcard Decks & Printable Flashcard Sheets.
  3. **QR-Scannable Printable Exams**: Generates `printable_exams` (`version_hash`, `qr_payload`, bubble/response layout) + in-app camera QR & answer scanner that grades and logs attempts into FF2.
- **AI Layout & Diagram Assistant**: Suggests relevant `source_figures` and Mermaid concept diagrams grounded in the source.

### FF4: Multi-Mode Quiz Taker (`taker.html?quizId=`)
- **Lessons Hub**: Lessons are the quiz's sections; the user multi-selects lessons and plays them as one session via `start_quiz_session(p_section_ids)`.
- **Mode Hub**:
  1. **Normal Quiz**: Chronological section-by-section quiz with review-before-submit and post-submit source-highlighted explanations (`question_snippet`, `answer_snippet`, `source_page`). **Exam Levels** (applied server-side from the stored session): L1 Practice (correct choice shown first, whole quiz's answers visible by design, attempts never touch mastery/FSRS), L2 shuffled choices, L3 shuffled questions too, L4 rephrased variant. `suggest_exam_level` proposes a level from non-practice accuracy (<50% -> 1, <70% -> 2, <85% -> 3, else 4); the user can override it.
  2. **Tiered Mastery**: Progression across `Tier 1 -> 2 -> 3`.
  3. **Kahoot Solo**: Timed colored shape tiles with an adjustable per-question timer (5-60 s, default 20); points = 500 + 500 x speed.
  4. **3D Flashcards**: Active recall feeding FSRS scheduling.
- **In-Play & Stats**: Elapsed timer during play; per-question stats via `get_question_stats`, sortable Default / Most Wrong / Slowest.
- **Removed in M7**: Live multiplayer Kahoot (PIN lobby, `live_sessions` / `live_participants`, Supabase Realtime) and streak scoring.
- **Security & Portability**: Graded modes grade strictly via `public.grade_attempt()` RPC (`quiz_secrets.variant_answer_keys` never sent to client; L1 Practice is the deliberate exception). Preserve `formatVersion: 2` JSON import/export compatibility.

### FF5: Distributed Multi-DB Supabase, Data Warehouse & Isolated Admin (`apps/admin`)
- **Project 1 (`supabase/operational/`)**: `public` + `quiz_secrets` + `pgvector` + `embed-and-sync-dw` Edge Function.
- **Project 2 (`supabase/warehouse/`)**: `dw` star schema (`dim_users`, `dim_subjects`, `dim_aqg_versions`, `fact_feature_events`, `fact_question_attempts`, `fact_learning_velocity`, `fact_aqg_generations`) + `admin_ops` (`admin_users`, `admin_audit_logs`) + read views (`v_top_features`, `v_learner_velocity`, `v_aqg_version_progress`).
- **`apps/admin`**: Separate vanilla HTML/CSS/JS app authenticating strictly against Project 2 (`admin_ops.is_platform_admin()`). Shows most-used features, learner improvement velocity, and the **AQG Progress Inspector** (`generation_version`, context received, NLP variables, edit distance, acceptance rate, downstream student accuracy).

### FF6: Hybrid RAG + NLP-Decomposed Cross-Topic AQG
- **Hybrid RAG**: `match_source_chunks()` combines `pgvector` cosine similarity (70%) + `tsvector` lexical rank (30%).
- **Polysemy Disambiguation**: `concept_senses` keys terms by `(subject_id, normalized_term, sense_cluster_id)` so one word can hold 5+ distinct definitions across pages/topics without false duplicate suppression.
- **NLP Variable Decomposition**: `question_nlp_variables` stores `{ subject_phrase, verb_predicate, object_complement, modifiers, discourse_relation, entity_type, sense_id, salience_score }` for cross-topic sentence ranking, accurate in-place blanking, and sense-aware distractors.
