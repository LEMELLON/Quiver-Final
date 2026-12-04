# AQG (Automated Question Generation) Offload Handoff

**Offloaded on:** 2026-11-26  
**Reason:** Replaced the server-relayed + NL-AQG pipeline in `apps/web` with the proven direct-browser `online-quiz-maker` engine (`apps/web/js/maker-engine/`), keeping `Quiver-Final`'s 3-column dark Maker Studio UI, Unified Source Viewer, flat `Duplicate ▾` sibling cards, and Supabase persistence.

---

## 1. Offloaded File Inventory

| Original Location in `Quiver-Final` | Archived Location | Role |
|---|---|---|
| `apps/web/js/qwen-aqg.js` | `archive/aqg-offload/web-js/qwen-aqg.js` | Client-side WebGPU Qwen2.5 AQG (whole-source chunking, snippet gen, variant gen, distractor regen, stem rewrite) |
| `apps/web/js/qwen-aqg.test.ts` | `archive/aqg-offload/web-js/qwen-aqg.test.ts` | Unit tests for `qwen-aqg.js` |
| `apps/web/js/nl-aqg.js` | `archive/aqg-offload/web-js/nl-aqg.js` | Stage-1 linguistic extraction (POS-like/structural indicators) feeding `qwen-aqg.js` Stage-2 |
| `apps/web/js/nl-aqg.test.ts` | `archive/aqg-offload/web-js/nl-aqg.test.ts` | Unit tests for `nl-aqg.js` |
| `apps/web/api/aqg.js` | `archive/aqg-offload/web-api/aqg.js` | Vercel serverless endpoint `POST /api/aqg` (whole_source, page_range, topic modes via Hybrid RAG) |
| `apps/web/api/aqg-assist.js` | `archive/aqg-offload/web-api/aqg-assist.js` | Vercel serverless endpoint `POST /api/aqg-assist` (from_snippet, variant, distractors, rewrite) |
| `apps/web/api/aqg.test.ts` | `archive/aqg-offload/web-api/aqg.test.ts` | Unit tests for `/api/aqg` |
| `apps/web/api/_ai.js` | `archive/aqg-offload/web-api/_ai.js` | Server-side AI relay & provider resolution (OpenRouter default + BYOK Gemini/OpenAI/OpenRouter/NVIDIA NIM) |
| `apps/web/api/ai-models.js` | `archive/aqg-offload/web-api/ai-models.js` | Server-side `POST /api/ai-models` key model discovery proxy |
| `packages/ai-aqg/` | `archive/aqg-offload/packages-ai-aqg/` | Shared `@quiver/ai-aqg` package (prompt templates, JSON schemas, grounding verifier, variant generator) |

### Left Intact (Do Not Delete)
- **Operational Supabase DB tables & RPCs:** `aqg_runs`, `question_nlp_variables`, `match_source_chunks`, and `supabase/operational/supabase/functions/embed-and-sync-dw` remain in Supabase so no migrations need reverting and Hybrid RAG can be re-attached anytime.
- **`apps/web/js/qwen-local.js` & `apps/web/js/qwen-worker.js`:** Retained in active `apps/web/js/` because the new `maker-engine/ai-provider.js` uses `qwenGenerate`, `computePageBudgetChars`, and `planPageChunks` for WebGPU Qwen inference.
- **`eslint.config.mjs`:** Ignores `"archive/**"`.

---

## 2. How the Offloaded AQG System Used to Work

### A. Server-Side Hybrid RAG + Relay (`web-api/` + `packages-ai-aqg/`)
1. **Document Ingestion & Embeddings:** When a source was uploaded, `apps/web/js/doc-ingest.js` saved `source_pages` to Supabase Operational DB and invoked the Edge Function `embed-and-sync-dw` to chunk pages, compute embeddings, and store vectors for `match_source_chunks`.
2. **`POST /api/aqg` (`web-api/aqg.js`):**
   - Authenticated via Supabase Bearer token, verified quiz ownership, and loaded `source_pages` (for `whole_source` / `page_range`) or queried `match_source_chunks` (for `topic` mode).
   - Resolved the AI provider via `_ai.js`: either server `OPENROUTER_API_KEY` (`openrouter/free`) or user-supplied BYOK (`gemini`, `openai`, `openrouter`, `nvidia-nim`) passed in the request body.
   - Called `@quiver/ai-aqg` prompt builders & grounding verifier (`verifyGrounding`), then persisted generated questions via `save_question` RPC and logged a row in `aqg_runs`.
3. **`POST /api/aqg-assist` (`web-api/aqg-assist.js`):**
   - Handled single-question helpers (`from_snippet`, `variant`, `distractors`, `rewrite`) through `_ai.js`.
4. **`POST /api/ai-models` (`web-api/ai-models.js`):**
   - Queried Gemini/OpenAI/OpenRouter/NIM `/models` endpoints on behalf of the browser to populate `#aiModelSelect`.

### B. Client-Side Two-Stage NL-AQG (`web-js/nl-aqg.js` + `web-js/qwen-aqg.js`)
1. **Stage 1 (`nl-aqg.js`):** Extracted candidate target terms, definitional/causal/list indicators, and sentence boundaries locally in JS (`extractLinguisticIndicators`, `formatIndicatorsForPrompt`).
2. **Stage 2 (`qwen-aqg.js`):** Packed pages into ~4096-token chunks (`computePageBudgetChars`, `planPageChunks`), injected Stage-1 indicators into compact JSON-schema prompts (`qwenGenerate`), and normalized/validated outputs before saving to Supabase.

---

## 3. How to Re-Attach AQG Later
1. Restore `archive/aqg-offload/packages-ai-aqg/` back to `packages/ai-aqg/` (picked up automatically by `pnpm-workspace.yaml`'s `packages/*` glob) and run `pnpm install`.
2. Restore `archive/aqg-offload/web-api/*` to `apps/web/api/` and `archive/aqg-offload/web-js/*` to `apps/web/js/`.
3. Re-add `/api/aqg`, `/api/aqg-assist`, and `/api/ai-models` routing or expose a toggle in `#aiProviderSelect` (e.g. `server-rag` mode) inside `apps/web/js/pages/maker.js`.
4. Run `pnpm typecheck`, `pnpm lint`, and `pnpm test` from the monorepo root.
