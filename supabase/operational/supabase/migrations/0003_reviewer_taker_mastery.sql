-- Operational DB (Project 1): FF3 Reviewer Maker, FF4 Taker & Live Kahoot, FF2 FSRS Mastery & Outbox
CREATE TABLE IF NOT EXISTS public.reviewers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  topic_id uuid REFERENCES public.topics(id) ON DELETE SET NULL,
  owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  title text NOT NULL,
  mode text NOT NULL DEFAULT 'canvas' CHECK (mode IN ('canvas', 'flashcards', 'printable_exam')),
  revision int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Copy-on-write elements: editing override_payload NEVER mutates questions/question_variants
CREATE TABLE IF NOT EXISTS public.reviewer_elements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reviewer_id uuid NOT NULL REFERENCES public.reviewers(id) ON DELETE CASCADE,
  page_index int NOT NULL DEFAULT 0,
  element_type text NOT NULL
    CHECK (element_type IN ('question_copy', 'keypoint', 'flashcard', 'diagram', 'text', 'shape', 'qr_block')),
  source_question_id uuid REFERENCES public.questions(id) ON DELETE SET NULL,
  source_highlight_id uuid REFERENCES public.standalone_highlights(id) ON DELETE SET NULL,
  source_figure_id uuid REFERENCES public.source_figures(id) ON DELETE SET NULL,
  x numeric NOT NULL DEFAULT 0,
  y numeric NOT NULL DEFAULT 0,
  w numeric NOT NULL DEFAULT 320,
  h numeric NOT NULL DEFAULT 180,
  z_index int NOT NULL DEFAULT 0,
  override_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  style_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.printable_exams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reviewer_id uuid NOT NULL REFERENCES public.reviewers(id) ON DELETE CASCADE,
  version_hash text NOT NULL,
  qr_payload jsonb NOT NULL,
  answer_sheet_layout jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- FF4 Live Multiplayer Kahoot Rooms
CREATE TABLE IF NOT EXISTS public.live_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  host_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pin_code text UNIQUE NOT NULL,
  status text NOT NULL DEFAULT 'lobby' CHECK (status IN ('lobby', 'active', 'finished')),
  current_question_index int NOT NULL DEFAULT 0,
  config_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.live_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  live_session_id uuid NOT NULL REFERENCES public.live_sessions(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  nickname text NOT NULL,
  score int NOT NULL DEFAULT 0,
  current_streak int NOT NULL DEFAULT 0,
  joined_at timestamptz NOT NULL DEFAULT now()
);

-- FF4 Solo & Live Quiz Sessions + Granular Attempt Log
CREATE TABLE IF NOT EXISTS public.quiz_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  live_session_id uuid REFERENCES public.live_sessions(id) ON DELETE SET NULL,
  mode text NOT NULL CHECK (mode IN ('normal', 'tiered', 'kahoot_solo', 'kahoot_live', 'flashcard', 'qr_exam')),
  exam_level smallint CHECK (exam_level BETWEEN 1 AND 4),
  score numeric NOT NULL DEFAULT 0,
  accuracy numeric(5,4),
  elapsed_seconds int NOT NULL DEFAULT 0,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.question_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.quiz_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  variant_id uuid REFERENCES public.question_variants(id) ON DELETE SET NULL,
  mode text NOT NULL,
  exam_level smallint,
  tier smallint,
  submitted_payload jsonb,
  is_correct boolean NOT NULL,
  is_skipped boolean NOT NULL DEFAULT false,
  time_ms int,
  dw_synced_at timestamptz,
  attempted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_question_attempts_dw_sync
  ON public.question_attempts (dw_synced_at) WHERE dw_synced_at IS NULL;

-- FF2 Gaokao + FSRS Mastery & Teaching Assistant Recommendations
CREATE TABLE IF NOT EXISTS public.user_question_mastery (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  times_seen int NOT NULL DEFAULT 0,
  times_correct int NOT NULL DEFAULT 0,
  times_wrong int NOT NULL DEFAULT 0,
  times_skipped int NOT NULL DEFAULT 0,
  total_time_ms bigint NOT NULL DEFAULT 0,
  fsrs_stability numeric(8,3) NOT NULL DEFAULT 1.0,
  fsrs_difficulty numeric(5,3) NOT NULL DEFAULT 5.0,
  fsrs_reps int NOT NULL DEFAULT 0,
  fsrs_lapses int NOT NULL DEFAULT 0,
  next_review_at timestamptz,
  suggest_retire boolean NOT NULL DEFAULT false,
  retired_by_user boolean NOT NULL DEFAULT false,
  last_attempt_at timestamptz,
  PRIMARY KEY (user_id, question_id)
);

CREATE TABLE IF NOT EXISTS public.study_schedule_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  quiz_id uuid REFERENCES public.quizzes(id) ON DELETE SET NULL,
  target_tier smallint,
  scheduled_for timestamptz NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Feature telemetry outbox for Data Warehouse sync
CREATE TABLE IF NOT EXISTS public.feature_event_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  subject_id uuid,
  event_name text NOT NULL,
  route text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  dw_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feature_event_outbox_dw_sync
  ON public.feature_event_outbox (dw_synced_at) WHERE dw_synced_at IS NULL;
