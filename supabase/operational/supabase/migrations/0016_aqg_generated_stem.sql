-- Original AI stem, so the warehouse can measure teacher edit distance.
ALTER TABLE public.question_nlp_variables ADD COLUMN IF NOT EXISTS generated_stem text;
