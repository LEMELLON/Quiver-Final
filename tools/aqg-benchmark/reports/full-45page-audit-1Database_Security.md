# Full 45-Page Highlight & Sync Audit — `1Database Security.pdf` (154 Gold MCQ Questions)

- **Quiz:** `1Database Security (154 Gold MCQ)` (`quizId: b6f02958-96f6-452e-b5e0-41c660d84f51`)
- **QA Login:** `qa_sync_bench@quiver.test` / `QuiverBench!2026` on `https://quiver-web-five.vercel.app`
- **Source:** `1Database Security.pdf` (45 pages; Page 2 is image-only)

---

## 1. Overall Results (Auto-Locator + Playwright + 5 Parallel `/browser` Auditors)

- **Auto-Located & Verified in Supabase:** **140 / 154 (90.9%)**
- **Text View Highlights (5 `/browser` Agents across Pages 1–45):** **140 / 140** located questions render amber/yellow/green highlights on the **exact right text**.
- **PDF View Canvas Highlights (Playwright + 5 `/browser` Agents):** Only **22 / 140 (15.7%)** rendered highlight boxes on the PDF canvas (**118 / 140 missing**). When boxes *did* render, Playwright measured **`0.0px` offset** (`deltaTopPx: 0, deltaLeftPx: 0`) against PDF.js's `.textLayer`.
- **Unlocatable Questions:** **14 / 154 (9.1%)** — `12` from `GLUED_WORD_MISMATCH`, `2` from `COMMA_JOINED_ENUM_MISMATCH`.

---

## 2. Complete Marked List of All 14 Unlocatable Questions

| Q# | Page | Reason | Observed Extraction / Sync Flaw | Question | Answer |
|---|---|---|---|---|---|
| **Q19** | p.7 | `GLUED_WORD_MISMATCH` | `examineall`, `duringa` | What does a Database audit involve reviewing the log for? | Reviewing log to examine all accesses and operations applied during a certain time period |
| **Q21** | p.9 | `COMMA_JOINED_ENUM_MISMATCH` | 3 separate bullet headings joined by commas | Which three factors determine whether to grant or deny access? | Data availability, Access acceptability, Authenticity assurance |
| **Q35** | p.12 | `COMMA_JOINED_ENUM_MISMATCH` | 2 separate bullet items joined by comma | What are the two levels at which discretionary privileges are assigned? | Account level, Relation (or table) level |
| **Q43** | p.14 | `GLUED_WORD_MISMATCH` | `Vof`, `Bto` (+ stem leak of `view V of R`) | What can owner A of relation R create so that view V of R only includes tuples B is allowed to see? | view V of R |
| **Q44** | p.14 | `GLUED_WORD_MISMATCH` | `Bto` | What privilege does owner A grant on view V to user B? | SELECT |
| **Q45** | p.14 | `GLUED_WORD_MISMATCH` | `Vof`, `Bto` | How can view V be defined in SQL to restrict which tuples of R user B sees? | with a query that selects only those tuples from R that A wants B to access |
| **Q55** | p.17 | `GLUED_WORD_MISMATCH` | `Bell-LaPadula` vs `Bell-La Padula` (+ false dup of Q53) | Which model classifies subjects and objects into security classes? | Subject and object classifications |
| **Q82** | p.24 | `GLUED_WORD_MISMATCH` | `contentinto` | What does content-based access control take into account? | protection object content |
| **Q89** | p.26 | `GLUED_WORD_MISMATCH` | `commandin` | How does SQL manipulation work in an SQL injection attack? | Changes an SQL command in the application |
| **Q90** | p.26 | `GLUED_WORD_MISMATCH` | `conditionsto` | What is an example of SQL manipulation? | adding conditions to the WHERE clause |
| **Q103** | p.30 | `GLUED_WORD_MISMATCH` | `relation(table)` (+ false dup of Q100) | What is a Population in statistical database security? | set of tuples of a relation (table) that satisfy some selection condition |
| **Q105** | p.31 | `GLUED_WORD_MISMATCH` | `individualinformation`, `tothe` (+ false dup of Q104) | What are two ways to prevent inference from statistical queries? | Provide minimum threshold on number of tuples, Prohibit sequences of queries that refer repeatedly to the same population |
| **Q109** | p.32 | `GLUED_WORD_MISMATCH` | `alongwhich`, `orimplicitly` | What are flow policies? | channels along which information is allowed to move |
| **Q116** | p.34 | `GLUED_WORD_MISMATCH` | `keyto` (+ false dup of Q115) | What does the authorized receiver need to recover the original data? | a decryption key |

---

## 3. Root Causes & System Requirements Exposed Across All 45 Pages

1. **Glued Words Breaking Sync & Highlighting (`text-fixer.js`):**
   - Observed across Pages 1–45: `examineall`, `duringa`, `Vof`, `Bto`, `currentlyin`, `contentinto`, `commandin`, `conditionsto`, `relation(table)`, `individualinformation`, `tothe`, `orimplicitly`, `alongwhich`, `temporalsynchronization`, `keyto`, `keysto`, `releaseddata`, `RamezElmasri`.
   - Causes 12/14 unlocatable items and forces false `Suspected duplicate` warnings.
2. **PDF View (`Visual`) Missing 118/140 Canvas Boxes (`pdf-viewer.js`):**
   - PDF.js's raw `.textLayer` splits words into single-char/fragment spans and retains raw kerning/glued tokens (`RamezElmasri`), whereas `source_snippet` / `answer_snippet` uses `fixExtractedText`. When a snippet *does* match, alignment is `0.0px` (`deltaTopPx: 0, deltaLeftPx: 0`).
3. **Comma-Joined Multi-Bullet Answers (`Q21`, `Q35`):**
   - When an enumeration answer joins separate bullet lines with `, `, `fuzzyIncludes` fails because the source has `\n` instead of `,`.
4. **Question & Repetition Flaws:**
   - **Q43 stem leak:** Answer `view V of R` appears verbatim inside the question stem.
   - **False duplicate warnings:** `Q55` (`Bell-LaPadula` assigned `Mandatory access control` target term, colliding with `Q53`), plus `Q103`/`Q105`/`Q116` colliding with neighboring questions on the same slide.
   - **Cross-page/same-slide target-term collisions:** `Digital Signatures`, `30.8 Privacy Issues and Preservation`, `Data quality`, `Oracle label security`, `Virtual private database (VPD) technology`.
