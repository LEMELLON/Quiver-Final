/* global process, console, setTimeout, document, window */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';
import { startLocalServer } from './local-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Parse CLI arguments
const args = process.argv.slice(2);
function getArg(name, defaultValue) {
  const prefix = `--${name}=`;
  const found = args.find(a => a.startsWith(prefix));
  if (!found) return defaultValue;
  const val = found.slice(prefix.length);
  if (val === 'true') return true;
  if (val === 'false') return false;
  if (!isNaN(Number(val))) return Number(val);
  return val;
}

function parseBoolArg(name, defaultValue) {
  if (args.includes(`--${name}`)) return true;
  const val = getArg(name, defaultValue);
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  const normalized = String(val).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off', ''].includes(normalized)) return false;
  return defaultValue;
}

const WORKERS = Number(getArg('workers', 3));
const ACTIONS = Number(getArg('actions', 40));
const SEED = Number(getArg('seed', 42));
const HEADLESS = parseBoolArg('headless', false);
const PAGES_ARG = String(getArg('pages', 'repo,maker,taker,scan'));
const PAGES = PAGES_ARG.split(',').map(p => p.trim()).filter(Boolean);
const PORT = Number(getArg('port', 4173));
const FIXTURE_MODE = getArg('fixture', '') === 'mock';
const STRICT_MODE = parseBoolArg('strict', false);

const EXECUTABLE_PATH = 'C:\\Users\\Danny B. Cantillon\\AppData\\Local\\ms-playwright\\chromium-1255\\chrome-win64\\chrome.exe';
const actualExecutablePath = fs.existsSync(EXECUTABLE_PATH) ? EXECUTABLE_PATH : chromium.executablePath();

// Mulberry32 PRNG
function createMulberry32(seed) {
  let t = seed >>> 0;
  return function() {
    t += 0x6D2B79F5;
    let z = Math.imul(t ^ (t >>> 15), t | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

async function runChaos() {
  const rootDir = path.resolve('D:\\ProgramingProjects\\WorkingOnCurrently\\Quiver-Final\\apps\\web');
  console.log(`[Chaos Harness] Starting local server for rootDir: ${rootDir} on port ${PORT} (fixtureMode=${FIXTURE_MODE})...`);
  const serverInstance = await startLocalServer({ rootDir, port: PORT, fixtureMode: FIXTURE_MODE });
  console.log(`[Chaos Harness] Local server running at ${serverInstance.url}`);

  const results = {
    workers: WORKERS,
    actionsPerWorker: ACTIONS,
    seed: SEED,
    headless: HEADLESS,
    fixtureMode: FIXTURE_MODE,
    strictMode: STRICT_MODE,
    pages: PAGES,
    startTime: new Date().toISOString(),
    workerReports: [],
    summary: {
      totalActions: 0,
      appErrors: 0,
      warnings: 0,
      authOrExternalErrors: 0,
      mainThreadFreezes: 0,
      modalClickTraps: 0,
      stuckUiErrors: 0,
      horizontalOverflows: 0
    }
  };

  try {
    const workerPromises = [];

    for (let i = 0; i < WORKERS; i++) {
      const workerIndex = i + 1;
      const workerSeed = SEED + workerIndex;
      const pageType = PAGES[i % PAGES.length];
      const targetUrl = FIXTURE_MODE && pageType === 'maker'
        ? `${serverInstance.url}/maker.html?quizId=fixture-quiz-1`
        : `${serverInstance.url}/${pageType}.html`;

      // Tile windows nicely: 3 columns, 2 rows
      const col = i % 3;
      const row = Math.floor(i / 3);
      const windowX = col * 920;
      const windowY = row * 720;

      workerPromises.push((async () => {
        const prng = createMulberry32(workerSeed);
        let currentAction = { step: 0, kind: 'init', selector: '' };
        const workerLog = {
          workerIndex,
          pageType,
          targetUrl,
          actionsExecuted: 0,
          heapSnapshots: [],
          consoleErrors: [],
          consoleWarnings: [],
          pageErrors: [],
          networkErrors: [],
          freezes: 0,
          modalTraps: 0,
          stuckUiErrors: 0,
          horizontalOverflows: 0
        };

        const browser = await chromium.launch({
          executablePath: actualExecutablePath,
          headless: HEADLESS,
          args: [
            `--window-position=${windowX},${windowY}`,
            '--window-size=900,680',
            '--no-default-browser-check',
            '--disable-infobars'
          ]
        });

        const context = await browser.newContext({
          viewport: { width: 900, height: 680 }
        });

        if (FIXTURE_MODE) {
          const mockAiBase = `${serverInstance.url}/__mock_ai__/v1`;
          await context.addInitScript(({ aiBase }) => {
            try {
              const exp = Math.floor(Date.now() / 1000) + 3600;
              window.localStorage.setItem('sb-127-auth-token', JSON.stringify({
                access_token: 'mock-token',
                token_type: 'bearer',
                expires_in: 3600,
                expires_at: exp,
                refresh_token: 'mock-refresh',
                user: { id: 'mock-user-1', email: 'qa@quiver.local', user_metadata: { full_name: 'QA User' } },
              }));
              window.localStorage.setItem('quiver.aiProvider', 'openai-compatible');
              window.localStorage.setItem('quiver.byokBaseUrl', aiBase);
              window.localStorage.setItem('quiver.byokModel', 'qwen3:4b');
            } catch {
              // ignore storage errors
            }
          }, { aiBase: mockAiBase });
        }

        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Performance.enable');
        await cdp.send('Runtime.enable');
        await cdp.send('Log.enable');

        const logErrorEvent = (source, detail) => {
          results.summary.appErrors++;
          console.error(`[LIVE ERROR w${workerIndex} step ${currentAction.step} ${currentAction.kind}] (${source}) ${detail}`);
        };
        const logWarnEvent = (source, detail) => {
          results.summary.warnings++;
          console.warn(`[LIVE WARN w${workerIndex} step ${currentAction.step} ${currentAction.kind}] (${source}) ${detail}`);
        };

        // Track console, CDP Runtime/Log, & page errors
        page.on('console', msg => {
          const type = msg.type();
          const text = msg.text();
          if (type === 'error') {
            workerLog.consoleErrors.push({ text, action: { ...currentAction }, time: Date.now() });
            logErrorEvent('console.error', text);
          } else if (type === 'warning') {
            workerLog.consoleWarnings.push({ text, action: { ...currentAction }, time: Date.now() });
            logWarnEvent('console.warn', text);
          }
        });

        page.on('pageerror', err => {
          workerLog.pageErrors.push({ message: err.message, stack: err.stack, action: { ...currentAction }, time: Date.now() });
          logErrorEvent('pageerror', err.message);
        });

        cdp.on('Runtime.exceptionThrown', (params) => {
          const desc = params?.exceptionDetails?.exception?.description || params?.exceptionDetails?.text || 'Uncaught exception';
          workerLog.pageErrors.push({ message: desc, action: { ...currentAction }, time: Date.now() });
          logErrorEvent('Runtime.exceptionThrown', desc);
        });

        cdp.on('Log.entryAdded', (params) => {
          const entry = params?.entry;
          if (!entry) return;
          if (entry.level === 'error') {
            workerLog.consoleErrors.push({ text: entry.text, source: entry.source, action: { ...currentAction }, time: Date.now() });
            logErrorEvent(`Log.${entry.source}`, entry.text);
          } else if (entry.level === 'warning') {
            workerLog.consoleWarnings.push({ text: entry.text, source: entry.source, action: { ...currentAction }, time: Date.now() });
            logWarnEvent(`Log.${entry.source}`, entry.text);
          }
        });

        page.on('requestfailed', req => {
          const url = req.url();
          const errText = req.failure()?.errorText || 'requestfailed';
          if (errText === 'net::ERR_ABORTED') return;
          const isAuthOrExternal = url.includes('supabase.co') || url.includes('esm.sh') || url.includes('cdnjs.cloudflare.com');
          workerLog.networkErrors.push({ url, status: 0, errorText: errText, isAuthOrExternal, action: { ...currentAction }, time: Date.now() });
          if (isAuthOrExternal) {
            results.summary.authOrExternalErrors++;
          } else {
            logErrorEvent('requestfailed', `${url} (${errText})`);
          }
        });

        page.on('response', response => {
          const status = response.status();
          const url = response.url();
          if (status >= 400) {
            const isAuthOrExternal = status === 401 || status === 403 || url.includes('supabase.co');
            workerLog.networkErrors.push({ url, status, isAuthOrExternal, action: { ...currentAction }, time: Date.now() });
            if (isAuthOrExternal) {
              results.summary.authOrExternalErrors++;
            } else {
              logErrorEvent(`http ${status}`, url);
            }
          }
        });

        try {
          console.log(`[Worker ${workerIndex}] Navigating to ${targetUrl}`);
          await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
        } catch {
          // ignore initial nav timeout if SPA handles it
        }

        for (let actionStep = 1; actionStep <= ACTIONS; actionStep++) {
          results.summary.totalActions++;
          workerLog.actionsExecuted++;
          currentAction = { step: actionStep, kind: 'start', selector: '' };

          try {
            // Check main-thread responsiveness (>2000ms freeze check)
            const evalStart = Date.now();
            await Promise.race([
              cdp.send('Runtime.evaluate', { expression: '1 + 1' }),
              new Promise((_, rej) => setTimeout(() => rej(new Error('Main thread freeze timeout')), 2000))
            ]);
            const evalDuration = Date.now() - evalStart;
            if (evalDuration > 2000) {
              workerLog.freezes++;
              results.summary.mainThreadFreezes++;
            }
          } catch {
            workerLog.freezes++;
            results.summary.mainThreadFreezes++;
          }

          // Periodic heap usage check every 10 actions
          if (actionStep % 10 === 0) {
            try {
              const heap = await cdp.send('Runtime.getHeapUsage');
              const metrics = await cdp.send('Performance.getMetrics');
              const domNodes = metrics.metrics.find(m => m.name === 'Nodes')?.value || 0;
              workerLog.heapSnapshots.push({
                step: actionStep,
                usedSize: heap.usedSize,
                totalSize: heap.totalSize,
                domNodes
              });
            } catch {
              // ignore
            }
          }

          // Perform chaotic interactions
          try {
            const interactiveElements = await page.$$('button, a, input, select, textarea, [role="button"], [tabindex="0"], summary');
            
            // Filter out forbidden logout/destructive elements
            const safeElements = [];
            for (const el of interactiveElements) {
              const id = await el.getAttribute('id') || '';
              const className = await el.getAttribute('class') || '';
              const dataAction = await el.getAttribute('data-action') || '';
              const text = (await el.textContent() || '').toLowerCase();

              if (id.includes('Logout') || id.includes('logout') ||
                  className.includes('logout') ||
                  dataAction === 'logout' ||
                  /sign\s*out|log\s*out|delete\s*subject/i.test(text)) {
                continue; // Strict Safety Guardrail
              }
              safeElements.push(el);
            }

            const randRoll = prng();
            if (safeElements.length > 0 && randRoll < 0.6) {
              // Click safe random element
              const targetEl = safeElements[Math.floor(prng() * safeElements.length)];
              const elId = await targetEl.getAttribute('id').catch(() => '');
              const elCls = await targetEl.getAttribute('class').catch(() => '');
              currentAction = { step: actionStep, kind: 'click', selector: elId ? `#${elId}` : (elCls || 'element') };
              const box = await targetEl.boundingBox();
              if (box && box.width > 0 && box.height > 0) {
                const x = box.x + box.width * (0.2 + prng() * 0.6);
                const y = box.y + box.height * (0.2 + prng() * 0.6);

                await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
                await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
                await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
              }
            } else if (randRoll < 0.8) {
              currentAction = { step: actionStep, kind: 'wheel', selector: 'viewport' };
              // Scroll / Wheel
              const deltaX = Math.floor((prng() - 0.5) * 300);
              const deltaY = Math.floor((prng() - 0.5) * 400);
              await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 450, y: 340, deltaX, deltaY });
            } else if (randRoll < 0.92) {
              currentAction = { step: actionStep, kind: 'key', selector: 'document' };
              // Key input / navigation (guard Tab/Enter against logout/destructive buttons)
              await page.evaluate(() => {
                const isForbidden = (el) => {
                  if (!el) return false;
                  const id = (el.getAttribute('id') || '').toLowerCase();
                  const cls = (el.getAttribute('class') || '').toLowerCase();
                  const dataAction = (el.getAttribute('data-action') || '').toLowerCase();
                  const text = ((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '')).toLowerCase();
                  return id.includes('logout') || cls.includes('logout') || dataAction === 'logout' ||
                    /sign\s*out|log\s*out|delete\s*subject/i.test(text);
                };
                document.querySelectorAll('button, a, input, select, textarea, [role="button"], [tabindex], summary').forEach((el) => {
                  if (isForbidden(el)) {
                    el.setAttribute('tabindex', '-1');
                  }
                });
                const active = document.activeElement;
                if (active && (isForbidden(active) || isForbidden(active.closest?.('button, a, [role="button"]')))) {
                  active.blur();
                }
              });

              const keys = ['ArrowDown', 'ArrowUp', 'Tab', 'Escape', 'Enter'];
              const key = keys[Math.floor(prng() * keys.length)];

              if (key === 'Enter') {
                const activeForbidden = await page.evaluate(() => {
                  const active = document.activeElement;
                  if (!active) return false;
                  const target = active.closest?.('button, a, [role="button"]') || active;
                  const id = (target.getAttribute?.('id') || '').toLowerCase();
                  const cls = (target.getAttribute?.('class') || '').toLowerCase();
                  const dataAction = (target.getAttribute?.('data-action') || '').toLowerCase();
                  const text = ((target.textContent || '') + ' ' + (target.getAttribute?.('aria-label') || '') + ' ' + (target.getAttribute?.('title') || '')).toLowerCase();
                  const forbidden = id.includes('logout') || cls.includes('logout') || dataAction === 'logout' ||
                    /sign\s*out|log\s*out|delete\s*subject/i.test(text);
                  if (forbidden) active.blur?.();
                  return forbidden;
                });
                if (!activeForbidden) {
                  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key });
                  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key });
                }
              } else {
                await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key });
                await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key });
                if (key === 'Tab') {
                  await page.evaluate(() => {
                    const active = document.activeElement;
                    if (!active) return;
                    const target = active.closest?.('button, a, [role="button"]') || active;
                    const id = (target.getAttribute?.('id') || '').toLowerCase();
                    const cls = (target.getAttribute?.('class') || '').toLowerCase();
                    const dataAction = (target.getAttribute?.('data-action') || '').toLowerCase();
                    const text = ((target.textContent || '') + ' ' + (target.getAttribute?.('aria-label') || '') + ' ' + (target.getAttribute?.('title') || '')).toLowerCase();
                    if (id.includes('logout') || cls.includes('logout') || dataAction === 'logout' ||
                        /sign\s*out|log\s*out|delete\s*subject/i.test(text)) {
                      active.blur?.();
                    }
                  });
                }
              }
            } else if (randRoll < 0.96) {
              currentAction = { step: actionStep, kind: 'adversarial_burst', selector: '#scanProgressModal' };
              // Simultaneous adversarial burst: open modal/scan + Cancel + Minimize + Escape + Close within 50ms
              await page.evaluate(() => {
                const openers = ['#qwenToggleBtn', '#scanPageBtn', '#scanRangeBtn', '.source-scan-btn'];
                for (const sel of openers) {
                  const el = document.querySelector(sel);
                  if (el && !el.disabled) {
                    el.click();
                    break;
                  }
                }
              });
              await new Promise(r => setTimeout(r, 15));
              await page.evaluate(() => {
                document.getElementById('scanStopBtn')?.click();
                document.getElementById('scanMinimizeBtn')?.click();
                document.getElementById('closeScanModalBtn')?.click();
                document.getElementById('closeQwenModalBtn')?.click();
              });
              await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
              await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape' });
            } else {
              // Modal trap detection / escape click
              const modalBackdrop = await page.$('.modal, [role="dialog"], .fixed.inset-0');
              if (modalBackdrop) {
                const box = await modalBackdrop.boundingBox();
                if (box) {
                  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
                  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape' });
                  workerLog.modalTraps++;
                  results.summary.modalClickTraps++;
                }
              }
            }
          } catch {
            // Non-fatal chaos action error
          }

          if (actionStep % 10 === 0) {
            try {
              const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
              if (hasOverflow) {
                workerLog.horizontalOverflows++;
                results.summary.horizontalOverflows++;
                console.warn(`[LIVE LAYOUT w${workerIndex} step ${actionStep}] Horizontal overflow detected (scrollWidth > innerWidth)`);
              }
            } catch {
              // ignore
            }
          }

          // Small random delay between actions (10ms - 50ms)
          const delayMs = Math.floor(10 + prng() * 40);
          await new Promise(r => setTimeout(r, delayMs));
        }

        // Stuck-UI oracle after closing modals
        currentAction = { step: ACTIONS + 1, kind: 'stuck_ui_oracle', selector: 'document' };
        try {
          await page.evaluate(() => {
            document.getElementById('scanStopBtn')?.click();
            document.getElementById('scanDoneBtn')?.click();
            document.getElementById('closeScanModalBtn')?.click();
            document.getElementById('closeQwenModalBtn')?.click();
          });
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape' });
          await new Promise(r => setTimeout(r, 100));

          const stuckItems = await page.evaluate(() => {
            const modalOpen = !document.getElementById('scanProgressModal')?.classList.contains('hidden');
            const pillOpen = !document.getElementById('scanProgressPill')?.classList.contains('hidden');
            if (modalOpen || pillOpen) return [];
            const bad = [];
            document.querySelectorAll('.source-scan-btn, #runScanRangeBtn, #qwenLoadBtn, #scanStopBtn').forEach((btn) => {
              const txt = (btn.textContent || '').trim();
              if (/^(Scanning|Stopping)\.{0,3}$/i.test(txt)) {
                bad.push({ id: btn.id || btn.className, text: txt, disabled: Boolean(btn.disabled) });
              }
              if (btn.classList.contains('source-scan-btn') && btn.disabled) {
                bad.push({ id: btn.id || btn.className, text: txt, disabled: true });
              }
            });
            return bad;
          });
          if (stuckItems.length > 0) {
            workerLog.stuckUiErrors += stuckItems.length;
            results.summary.stuckUiErrors += stuckItems.length;
            results.summary.appErrors += stuckItems.length;
            console.error(`[Worker ${workerIndex}] Stuck UI detected:`, stuckItems);
          }
        } catch {
          // ignore oracle eval error if page navigated
        }

        await browser.close();
        results.workerReports.push(workerLog);
        console.log(`[Worker ${workerIndex}] Completed successfully (${workerLog.actionsExecuted} actions).`);
      })());
    }

    await Promise.all(workerPromises);
  } finally {
    console.log(`[Chaos Harness] Stopping local server...`);
    await serverInstance.close();
  }

  results.endTime = new Date().toISOString();

  // Write report to workspace Updates-From-Final directory
  const reportPath = path.resolve(__dirname, '..', '..', '..', 'Updates-From-Final', 'stress-report-latest.json');
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(results, null, 2), 'utf8');
  console.log(`[Chaos Harness] Saved structured JSON report to ${reportPath}`);

  // Print concise summary table to stdout
  console.log('\n============================================================');
  console.log('             CDP CHAOS STRESS HARNESS SUMMARY               ');
  console.log('============================================================');
  console.log(` Workers:               ${results.workers}`);
  console.log(` Actions per Worker:    ${results.actionsPerWorker}`);
  console.log(` Total Actions:         ${results.summary.totalActions}`);
  console.log(` App Errors:            ${results.summary.appErrors}`);
  console.log(` Warnings:              ${results.summary.warnings}`);
  console.log(` Auth/External Errors:  ${results.summary.authOrExternalErrors} (Supabase 401/403/offline)`);
  console.log(` Main-Thread Freezes:   ${results.summary.mainThreadFreezes}`);
  console.log(` Modal Click Traps:     ${results.summary.modalClickTraps}`);
  console.log(` Stuck UI Errors:       ${results.summary.stuckUiErrors}`);
  console.log(` Horizontal Overflows:  ${results.summary.horizontalOverflows}`);
  console.log('============================================================\n');

  if (STRICT_MODE && (
    results.summary.appErrors > 0 ||
    results.summary.mainThreadFreezes > 0 ||
    results.summary.stuckUiErrors > 0 ||
    results.summary.horizontalOverflows > 0
  )) {
    process.exit(1);
  }
}

runChaos().catch(err => {
  console.error('[Chaos Harness Fatal Error]', err);
  process.exit(1);
});
