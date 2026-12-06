-- Emerging Database Technology Prototypes (Quiver IM Lab)
-- Prototype 1: RAG Hybrid Text Search Indexing on source_chunks (12,000 rows)
--              Seq Scan ILIKE vs tsvector GIN Inverted Index vs pg_trgm GIN Trigram Index
-- Prototype 2: BRIN (Block Range INdex) vs B-tree on append-only question_attempts(attempted_at) (48,000 rows)
-- Executed and timed by lab.py emerging.

SELECT
  corr(extract(epoch FROM attempted_at)::double precision, ((ctid::text::point)[0])::double precision) AS physical_time_correlation
FROM public.question_attempts;
