# 20-File Corpus Master Analysis: `3-Agent vs. Qwen + AQG` & Highlight Sync

## 1. Key Findings Across All 20 Files (`corpus-20-qwen-aqg.md`)
- **Zero Stem Leaks & Zero Code-Fragment Leaks** across all 20 files.
- **Image-Heavy Decks (`edp1.pdf` 47/64 image-only, `edp.pdf` 18/29 image-only, `RIZ-1-Week-*` 1–10 hybrid image slides):** Require client OCR during upload (`doc-ingest.js`) to unlock embedded diagram/screenshot text.
- **Snippet Separation (`Q != Src`):** Working across prose & multi-line blocks (`6/6` on `RIZ-1-Week-3.pptx`), with single-bullet items still sharing `source_snippet === question_snippet` when no parent/sibling block is attached.

## 2. 4-Domain Representative Summary (`3-Agent Gold Oracle vs. Qwen + AQG`)
- **`RIZ-1-Week-3.pptx`:** 51 Gold (32 kept, 15 `T1_CORE`, 19 `REJECT`) → Stage 1: `62.5%` kept recall, `66.7%` T1 recall; Stage 2 `Qwen + AQG`: **6/6** matched Gold Kept (`0` Reject).
- **`Entity-Framework-Core-Database-First-Approach.pptx`:** 28 Gold (13 kept, 9 `T1_CORE`, 15 `REJECT`) → Stage 1: `38.5%` kept recall, `33.3%` T1 recall; Stage 2 `Qwen + AQG`: **4/4** matched Gold Kept (`0` Reject).
- **`AI-Engineering-Fundamentals-AI-Assisted-Final-Exam.pptx`:** 81 Gold (56 kept, 23 `T1_CORE`, 25 `REJECT`) → Stage 1: **`78.6%` kept recall**, **`69.6%` T1 recall**; Stage 2 `Qwen + AQG`: **4/4** matched Gold Kept (`0` Reject).
- **`AppDevHanzRoca.pdf`:** 319 Gold (243 kept, 61 `T1_CORE`, 76 `REJECT`) → Stage 1: `28.8%` kept recall, `47.5%` T1 recall; Stage 2 `Qwen + AQG`: **0/3** matched Gold Kept (`3/3` syllabus footer/heading leaks).

## 3. Live 2-`/browser` Highlight Sync Findings
- **`RIZ-1-Week-3.pptx` (PPTX Visual Stage + Text View):** **6/6 (100%)** clean highlights with bright magenta `.hl-active` + emerald-teal answer and **0 desyncs**.
- **`AppDevHanzRoca.pdf` (PDF View + Text View):** **Text View 3/3 clean**; **PDF View caught 2 bugs**:
  1. **Page 2 vertical offset/desync:** `Course Learning Outcomes` + items 1–17 rendered above the actual text in PDF View (overlapping `Course Description`), while Text View was exact.
  2. **Page 1 DOM-order footer match:** Matched bottom footer instead of top heading in PDF View, and `.NET` in `ASP.NET Core` triggered an early sentence split (`ASP`).

## 4. Prioritized Upgrades for the Next AQG & Highlighting Update
1. **Dynamic Repeated-Footer Filter (`nl-aqg.js`):** Strip any line appearing on `>= 40%` of pages (kills `AppDevHanzRoca.pdf`'s 11 repeated syllabus footers) and exclude `Week \d+\s*-` / `Course Learning Outcomes` section dividers.
2. **Protect Tech Names in `splitSentences` (`nl-aqg.js`):** Protect `ASP.NET`, `.NET`, `Node.js`, `Next.js` alongside `e.g.` / `Fig.` so `ASP.NET Core` never splits at `.NET`.
3. **Better Cloze Target Rules (`nl-aqg.js`):** Block prepositions/adjectives like `surrounding`, `Central`, `Economic` when they aren't domain NPs; prefer named concepts/acronyms/proper-noun phrases (`independent monarch`, `governor-general`, `Principalia`).
4. **PDF Highlight Box Position Fix (`pdf-viewer.js`):** Fix the vertical coordinate offset when `page-container` / `textLayer` has top padding or transform scaling (seen on `AppDevHanzRoca.pdf` p.2) and prefer earliest non-footer DOM match.
