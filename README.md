# Quiver: AI-Assisted Quiz Maker, Reviewer, and Assessment Platform

**Course:** IT EL 5 – Advanced Information Management (BSIT 3-8, Pamantasan ng Lungsod ng Valenzuela)

Quiver is a source-grounded quiz authoring and assessment platform built with vanilla HTML/CSS/JS frontends, dual Supabase PostgreSQL 17 databases (Operational OLTP + Isolated Data Warehouse), local Qwen AI / OCR support, and reproducible IM Lab benchmarking scripts.

## Architecture
- **`apps/web`** — User Web App (Authentication, Subject Repository, PDF/PPTX/DOCX/Image Ingest with OCR fallback, 3-Slot Grounded Quiz Maker & AQG, Multi-Mode Quiz Taker L1–L4, and FSRS Spaced Repetition).
- **`apps/admin`** — Isolated Admin & Data Warehouse Portal (BI Analytics Dashboard via Chart.js + Operational Control Plane).
- **`supabase/operational/`** — Supabase Project 1 (19 public tables, `quiz_secrets.variant_answer_keys`, `pgvector` HNSW + `tsvector` GIN hybrid RAG, append-only `audit_logs`, and Edge Functions `admin-bridge`, `embed-and-sync-dw`, `mongo-mirror`).
- **`supabase/warehouse/`** — Supabase Project 2 (`dw` Star Schema with 4 conformed dimensions, 4 fact tables, 3 BI views, and `admin_ops` watermarks).
- **`lab/`** — Reproducible IM Lab scripts for Portable PostgreSQL 17.2 and Portable MongoDB 8.0.4 (108,874-row dataset, negative security tests, 20-run `EXPLAIN (ANALYZE, BUFFERS)` tuning, `pg_dump`/`pg_restore`, streaming replication failover, ETL reconciliation, and GIN/BRIN benchmarks).

## Quick Start
1. Copy `.env.example` to `.env.local` and supply your Project 1 and Project 2 Supabase URLs and keys.
2. Run unit tests and lint checks:
   ```bash
   pnpm test
   pnpm lint
   ```
3. Start the local static + config server:
   ```bash
   pnpm start
   ```
4. Open `http://localhost:3000` in Chrome or Edge.
