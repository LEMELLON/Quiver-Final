/* global document, Event, console, process */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('../../node_modules/playwright-core');

const BASE_DIR = import.meta.dirname;
const AUTO_REPORT = path.join(BASE_DIR, 'reports', 'auto-locate-154-report.json');
const OUT_JSON = path.join(BASE_DIR, 'reports', 'playwright-154-highlights.json');
const OUT_MD = path.join(BASE_DIR, 'reports', 'playwright-154-highlights.md');

const QUIZ_URL = 'https://quiver-web-five.vercel.app/maker.html?quizId=b6f02958-96f6-452e-b5e0-41c660d84f51';
const LOGIN_URL = 'https://quiver-web-five.vercel.app/login';
const QA_EMAIL = 'qa_sync_bench@quiver.test';
const QA_PASS = 'QuiverBench!2026';

async function launchBrowser() {
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // try next
    }
  }
  return await chromium.launch({ headless: true });
}

async function main() {
  const autoData = JSON.parse(fs.readFileSync(AUTO_REPORT, 'utf8'));
  const items = autoData.results;

  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  try {
    await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.fill('input[type="text"], input[type="email"]', QA_EMAIL);
    await page.fill('input[type="password"]', QA_PASS);
    await page.click('button[type="submit"], button:has-text("Log In")');
    await page.waitForURL(/\/repo/, { timeout: 20000 });

    await page.goto(QUIZ_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => {
      const badge = document.querySelector('#questionCountBadge');
      return badge && /\b154\b/.test(badge.textContent || '');
    }, { timeout: 25000 });

    // Click the uploaded 1Database Security.pdf source
    const srcBtn = page.locator('#sourceList button:has-text("1Database Security.pdf")').first();
    await srcBtn.click();
    await page.waitForTimeout(2500);

    // Filter Question Editor to Current Page only so #questionNav never paginates per page
    const pageScopeBtn = page.locator('#qScopeToggle button:has-text("Page")').first();
    if (await pageScopeBtn.count()) {
      await pageScopeBtn.click();
      await page.waitForTimeout(300);
    }

    // Group question indices by page
    const byPage = new Map();
    items.forEach((it, idx) => {
      const p = Number(it.page);
      if (!byPage.has(p)) byPage.set(p, []);
      byPage.get(p).push({ idx, it });
    });

    const pdfResults = new Map();
    const offsetSamples = [];

    // Pass 1: PDF View (default)
    for (const [pageNo, group] of [...byPage.entries()].sort((a, b) => a[0] - b[0])) {
      await page.evaluate((p) => {
        const inp = document.querySelector('#pageInput');
        if (inp) {
          inp.value = String(p);
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }, pageNo);
      await page.waitForTimeout(500);

      for (let localIdx = 0; localIdx < group.length; localIdx++) {
        const { it } = group[localIdx];
        const res = await page.evaluate((cIdx) => {
          const chips = [...document.querySelectorAll('#questionNav button')];
          const chip = chips[cIdx];
          if (!chip) return { foundCard: false, chipsCount: chips.length };
          chip.click();
          const activeBoxes = document.querySelectorAll('#pdfHighlightLayer .pdf-hl-box.hl-active').length;
          const allPageBoxes = document.querySelectorAll('#pdfHighlightLayer .pdf-hl-box').length;

          let offset = null;
          if (activeBoxes > 0) {
            const box = document.querySelector('#pdfHighlightLayer .pdf-hl-box.hl-active');
            const layer = document.querySelector('#pdfHighlightLayer');
            const textLayer = document.querySelector('.textLayer, #pdfTextLayer');
            if (box && layer && textLayer) {
              const bRect = box.getBoundingClientRect();
              const spans = [...textLayer.querySelectorAll('span')].filter((s) => s.textContent?.trim());
              let nearest = null;
              for (const s of spans) {
                const sRect = s.getBoundingClientRect();
                const d = Math.abs(sRect.left - bRect.left) + Math.abs(sRect.top - bRect.top);
                if (!nearest || d < nearest.d) {
                  nearest = {
                    d,
                    deltaTopPx: Number((bRect.top - sRect.top).toFixed(1)),
                    deltaLeftPx: Number((bRect.left - sRect.left).toFixed(1)),
                    boxHeightPx: Number(bRect.height.toFixed(1)),
                    spanHeightPx: Number(sRect.height.toFixed(1)),
                    spanText: s.textContent.trim().slice(0, 40),
                  };
                }
              }
              offset = nearest;
            }
          }
          return { foundCard: true, activeBoxes, allPageBoxes, offset };
        }, localIdx);

        pdfResults.set(it.qNum, res);
        if (res.offset && offsetSamples.length < 15) {
          offsetSamples.push({ qNum: it.qNum, page: pageNo, ...res.offset });
        }
      }
    }

    // Pass 2: Switch to Text View
    const toggleBtn = page.locator('button[title*="Toggle Visual"]').first();
    await toggleBtn.click();
    await page.waitForTimeout(600);

    const textResults = new Map();
    for (const [pageNo, group] of [...byPage.entries()].sort((a, b) => a[0] - b[0])) {
      await page.evaluate((p) => {
        const inp = document.querySelector('#pageInput');
        if (inp) {
          inp.value = String(p);
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }, pageNo);
      await page.waitForTimeout(250);

      for (let localIdx = 0; localIdx < group.length; localIdx++) {
        const { it } = group[localIdx];
        const res = await page.evaluate((cIdx) => {
          const chips = [...document.querySelectorAll('#questionNav button')];
          const chip = chips[cIdx];
          if (!chip) return { foundCard: false };
          chip.click();
          const marks = [...document.querySelectorAll('#docTextContainer mark[data-hl-slot].hl-active')];
          const slots = marks.map((m) => m.dataset.hlSlot);
          return {
            foundCard: true,
            activeMarks: marks.length,
            hasSource: slots.some((s) => s.includes('source')),
            hasQuestion: slots.some((s) => s.includes('question')),
            hasAnswer: slots.some((s) => s.includes('answer')),
          };
        }, localIdx);
        textResults.set(it.qNum, res);
      }
    }

    const rows = items.map((it) => {
      const p = pdfResults.get(it.qNum) || {};
      const t = textResults.get(it.qNum) || {};
      return {
        qNum: it.qNum,
        page: it.page,
        autoStatus: it.status,
        autoReason: it.reason,
        pdfActiveBoxes: p.activeBoxes || 0,
        textActiveMarks: t.activeMarks || 0,
        textHasAnswer: Boolean(t.hasAnswer),
        question: it.question,
        answer: it.answer,
      };
    });

    const verifiedRows = rows.filter((r) => r.autoStatus !== 'UNLOCATABLE');
    const summary = {
      totalQuestions: rows.length,
      autoLocatedVerified: verifiedRows.length,
      autoUnlocatable: rows.length - verifiedRows.length,
      textViewHighlighted: verifiedRows.filter((r) => r.textActiveMarks > 0).length,
      textViewAnswerHighlighted: verifiedRows.filter((r) => r.textHasAnswer).length,
      pdfViewHighlighted: verifiedRows.filter((r) => r.pdfActiveBoxes > 0).length,
      pdfViewMissingOnCanvas: verifiedRows.filter((r) => r.pdfActiveBoxes === 0).length,
      offsetSamples,
    };

    fs.writeFileSync(OUT_JSON, JSON.stringify({ summary, rows }, null, 2), 'utf8');

    const md = [
      '# Live Playwright Highlight Verification — All 154 Gold Questions',
      '',
      `- **Auto-Located & Verified in Supabase:** ${summary.autoLocatedVerified} / ${summary.totalQuestions}`,
      `- **Text View Highlights Rendered (mark.hl-active > 0):** ${summary.textViewHighlighted} / ${summary.autoLocatedVerified}`,
      `- **Text View Answer Highlighted:** ${summary.textViewAnswerHighlighted} / ${summary.autoLocatedVerified}`,
      `- **PDF View Canvas Boxes Rendered (.pdf-hl-box.hl-active > 0):** ${summary.pdfViewHighlighted} / ${summary.autoLocatedVerified}`,
      `- **PDF View Missing on Canvas:** ${summary.pdfViewMissingOnCanvas} / ${summary.autoLocatedVerified}`,
      `- **Unlocatable (from extraction/sync):** ${summary.autoUnlocatable}`,
      '',
      '## Measured PDF Highlight Box Offsets (Sample)',
      '| Q# | Page | deltaTop (px) | deltaLeft (px) | Box H (px) | Span H (px) | Span Text |',
      '|---|---:|---:|---:|---:|---:|---|',
      ...offsetSamples.map((o) => `| ${o.qNum} | p.${o.page} | ${o.deltaTopPx} | ${o.deltaLeftPx} | ${o.boxHeightPx} | ${o.spanHeightPx} | ${o.spanText.replace(/\|/g, '/')} |`),
      '',
      '## Verified Questions Missing PDF Canvas Boxes (if any)',
      ...rows.filter((r) => r.autoStatus !== 'UNLOCATABLE' && r.pdfActiveBoxes === 0).slice(0, 20)
        .map((r) => `- **${r.qNum} (p.${r.page}):** TextMarks=${r.textActiveMarks}, PDFBoxes=0 | \`${r.answer.slice(0, 60)}\``),
    ];
    fs.writeFileSync(OUT_MD, md.join('\n'), 'utf8');

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
