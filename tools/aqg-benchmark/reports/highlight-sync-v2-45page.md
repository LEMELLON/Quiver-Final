# Highlight Sync v2 Verification Report (All 45 Pages — `1Database Security.pdf`)

- **Live URL:** https://quiver-web-five.vercel.app (`dpl_9LW3Kcy8rg441ePjwugmzLgXzSyz`)
- **Playwright 154-Q Automated Check:** PDF View canvas highlights jumped from **22 / 140 (15.7%) → 102 / 140 (72.9%)** at **0.0px offset** (`deltaTopPx: 0, deltaLeftPx: 0`).
- **5-Agent `/browser` Visual Check (Pages 1–45):**
  - **Active Highlight Color (`.hl-active`):** Confirmed working across all 5 slices in **both PDF View (`Visual`) and Text View** — selected question renders bright **magenta/pink** with **emerald-teal** answer highlight, while non-selected highlights dim cleanly.
  - **PDF View Boxes:** Now render & align cleanly across Pages 3–9, 11–13, 15–18, 20–37, 39–42 (Pages 10 and 38 still had 0/3 and 0/2 PDF boxes; ~38/140 located items still missing PDF boxes in Visual View even though they highlight in Text View).
- **Diagram & OCR Inventory:**
  - `IMAGE_ONLY`: Page 2
  - `HYBRID_DIAGRAM_TABLE`: Pages 19 (`Figure 30.2`), 30, 43 (`Figure 30.4`), 44 (`Figure 30.5`)
  - Live `OCR Page` confirmed extracting full multilevel `EMPLOYEE` tables on p.19 and 652 chars of Oracle Label Security diagram text on p.43.
- **Cross-Source `nl-aqg.js` + `qwen3:4b` Benchmark:**
  - `SDLC_Methodologies.pdf`: 18 cands, 4/6 kept, 3/4 verified, 0 stem/boilerplate leaks
  - `PPTx (1).pptx`: 18 cands, 6/6 kept, 3/6 verified, 0 stem/boilerplate leaks
  - `synthetic-ai-security.txt`: 13 cands, 6/6 kept, 4/6 verified, 0 stem/boilerplate leaks
