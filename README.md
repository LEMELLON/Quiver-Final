# Quiver

AI-assisted Quiz Maker, LMS Repository, Canva-style Reviewer Maker, Multi-Mode Quiz Taker, and Distributed Analytics / AQG Platform.

## Architecture ($0 Free Tier, Zero PC Hosting)
- **`apps/web`** — Learner & Educator app (FF1 Quiz Maker, FF2 LMS Repo & TA, FF3 Reviewer & QR Exam Maker, FF4 Quiz Taker)
- **`apps/admin`** — Strictly isolated Admin & Data Warehouse Portal (FF5 Usage Warehouse, Learning Velocity, AQG Progress Inspector)
- **`supabase/operational/`** — Supabase Project 1 (OLTP + `quiz_secrets` + `pgvector` RAG + Edge Function `embed-and-sync-dw` using free `gte-small` embeddings)
- **`supabase/warehouse/`** — Supabase Project 2 (Star-schema Data Warehouse `dw.*` + `admin_ops.*` + AQG telemetry views)
- **`packages/doc-ingest/reference/`** — Audited TypeScript upload parsers (PDF, ZIP-bomb guard, OCR, DOCX, XLSX)
- **`docs/`** — [QUIVER_SPEC.md](docs/QUIVER_SPEC.md), [HANDOFF_PROMPT.md](docs/HANDOFF_PROMPT.md), [SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md), [TEAM_WORKFLOW_HANDOFF.md](docs/TEAM_WORKFLOW_HANDOFF.md)

Deploying: see [docs/DEPLOY.md](docs/DEPLOY.md) (two separate Vercel Free projects).

## Quick Start
1. Follow [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md) to create your 2 free Supabase projects and push the starter migrations.
2. Copy `.env.example` to `.env.local` and fill in your Supabase + free Cloud DeepSeek (NVIDIA NIM / OpenRouter `:free`) keys.
3. Launch Claude Code CLI in this directory with Ponytail active and follow [docs/HANDOFF_PROMPT.md](docs/HANDOFF_PROMPT.md) milestone by milestone.
