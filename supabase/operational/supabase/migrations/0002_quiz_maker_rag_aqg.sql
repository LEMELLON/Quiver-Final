-- Operational DB (Project 1): Hybrid RAG, Polysemy Senses, Quiz Maker & AQG Telemetry
CREATE TABLE IF NOT EXISTS public.source_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES public.sources(id) ON DELETE CASCADE,
  page_no int NOT NULL,
  chunk_index int NOT NULL,
  content text NOT NULL,
  char_start int,
  char_end int,
  embedding vector(384),
  fts tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_source_chunks_embedding
  ON public.source_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_source_chunks_fts
  ON public.source_chunks USING gin (fts);
CREATE INDEX IF NOT EXISTS idx_source_chunks_source_page
  ON public.source_chunks (source_id, page_no);

-- Polysemy-aware sense clustering (allows 1 word to hold N distinct definitions)
CREATE TABLE IF NOT EXISTS public.concept_senses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  normalized_term text NOT NULL,
  sense_cluster_id int NOT NULL DEFAULT 1,
  label text,
  canonical_definition text NOT NULL,
  centroid vector(384),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subject_id, normalized_term, sense_cluster_id)
);

-- Quizzes & Google-Forms-style Sections
CREATE TABLE IF NOT EXISTS public.quizzes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  topic_id uuid REFERENCES public.topics(id) ON DELETE SET NULL,
  owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text,
  format_version int NOT NULL DEFAULT 2,
  revision int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.quiz_sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Questions (3-slot grounded snippets + manual sort_order + tier)
CREATE TABLE IF NOT EXISTS public.questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  section_id uuid REFERENCES public.quiz_sections(id) ON DELETE SET NULL,
  source_id uuid REFERENCES public.sources(id) ON DELETE SET NULL,
  sense_id uuid REFERENCES public.concept_senses(id) ON DELETE SET NULL,
  sort_order int NOT NULL DEFAULT 0,
  source_page int NOT NULL DEFAULT 1,
  target_term text NOT NULL DEFAULT '',
  source_snippet text NOT NULL DEFAULT '',
  question_snippet text NOT NULL DEFAULT '',
  answer_snippet text NOT NULL DEFAULT '',
  answer_scope text NOT NULL DEFAULT 'inside' CHECK (answer_scope IN ('inside', 'outside')),
  answer_page int,
  tier smallint NOT NULL DEFAULT 1 CHECK (tier IN (1, 2, 3)),
  definition_type text NOT NULL DEFAULT 'new' CHECK (definition_type IN ('new', 'extension')),
  verification_status text NOT NULL DEFAULT 'unclassified'
    CHECK (verification_status IN ('verified', 'unverified', 'unclassified')),
  verify_tier smallint DEFAULT 4 CHECK (verify_tier BETWEEN 1 AND 4),
  revision int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_questions_quiz_order
  ON public.questions (quiz_id, section_id, sort_order);

-- Question Variants (supports MCQ, T/F, Checkbox, Sentence, Situational)
CREATE TABLE IF NOT EXISTS public.question_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  variant_type text NOT NULL DEFAULT 'mcq'
    CHECK (variant_type IN ('mcq', 'true_false', 'checkbox', 'sentence', 'situational')),
  stem_style text NOT NULL DEFAULT 'blank'
    CHECK (stem_style IN ('blank', 'predicate', 'interrogative', 'declarative', 'scenario', 'custom')),
  question_text text NOT NULL DEFAULT '',
  choices jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_default boolean NOT NULL DEFAULT false,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Server-only answer keys (protected in quiz_secrets)
CREATE TABLE IF NOT EXISTS quiz_secrets.variant_answer_keys (
  variant_id uuid PRIMARY KEY REFERENCES public.question_variants(id) ON DELETE CASCADE,
  correct_answer_index int,
  correct_answer_indices int[],
  expected_text_answers text[],
  grading_rubric text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Standalone user highlights (reused in FF3 Reviewer Maker without requiring a question)
CREATE TABLE IF NOT EXISTS public.standalone_highlights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES public.sources(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  page_no int NOT NULL,
  snippet text NOT NULL,
  color text NOT NULL DEFAULT 'yellow',
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- AQG Runs & Natural Language Variable Decomposition (FF5 / FF6)
CREATE TABLE IF NOT EXISTS public.aqg_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id uuid REFERENCES public.quizzes(id) ON DELETE SET NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  generation_version text NOT NULL,
  provider text NOT NULL,
  model_id text NOT NULL,
  prompt_template_version text NOT NULL,
  retrieved_chunk_ids uuid[] NOT NULL DEFAULT '{}',
  raw_context_excerpt text,
  generated_count int NOT NULL DEFAULT 0,
  verified_count int NOT NULL DEFAULT 0,
  latency_ms int,
  status text NOT NULL DEFAULT 'ok',
  dw_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.question_nlp_variables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  aqg_run_id uuid REFERENCES public.aqg_runs(id) ON DELETE SET NULL,
  subject_phrase text,
  verb_predicate text,
  object_complement text,
  modifiers jsonb NOT NULL DEFAULT '[]'::jsonb,
  discourse_relation text,
  entity_type text,
  sense_id uuid REFERENCES public.concept_senses(id) ON DELETE SET NULL,
  salience_score numeric(5,4),
  created_at timestamptz NOT NULL DEFAULT now()
);
