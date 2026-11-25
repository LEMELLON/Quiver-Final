// PPTX Visual Slide Renderer (Pane 3) using JSZip 3.10.1
// Parses ppt/slides/slideN.xml + slideN.xml.rels + ppt/media/* into a 16:9 slide stage
// with background, positioned text boxes, bullets, embedded images, and <mark> highlights.

import { applyHighlights } from './highlighter.js';

const EMU_PER_INCH = 914400;
const DEFAULT_SLIDE_W = 12192000; // 13.333 in (16:9)
const DEFAULT_SLIDE_H = 6858000;  // 7.5 in

const zipCache = new Map(); // url -> Promise<{ zip, slidePaths, slideSize, mediaUrls }>

function ensureJSZip() {
  if (!window.JSZip) throw new Error('JSZip library not loaded');
  return window.JSZip;
}

function parseXml(xmlText) {
  return new DOMParser().parseFromString(xmlText, 'application/xml');
}

function getElementsByLocalName(root, localName) {
  const out = [];
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) out.push(all[i]);
  }
  return out;
}

function firstByLocalName(root, localName) {
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) return all[i];
  }
  return null;
}

function resolveRelTarget(baseDir, target) {
  if (!target) return '';
  const clean = target.replace(/^\//, '');
  if (clean.startsWith('ppt/')) return clean;
  const parts = (baseDir + '/' + clean).split('/');
  const stack = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

async function loadPptxDeck(url) {
  if (zipCache.has(url)) return zipCache.get(url);

  const promise = (async () => {
    const JSZip = ensureJSZip();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch PPTX (${res.status})`);
    const buf = await res.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);

    // Read slide size from presentation.xml
    let slideW = DEFAULT_SLIDE_W;
    let slideH = DEFAULT_SLIDE_H;
    const presFile = zip.file('ppt/presentation.xml');
    if (presFile) {
      const presDoc = parseXml(await presFile.async('text'));
      const sldSz = firstByLocalName(presDoc, 'sldSz');
      if (sldSz) {
        slideW = Number(sldSz.getAttribute('cx')) || DEFAULT_SLIDE_W;
        slideH = Number(sldSz.getAttribute('cy')) || DEFAULT_SLIDE_H;
      }
    }

    // Collect ordered slide paths
    const slidePaths = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
        return na - nb;
      });

    // Preload media blobs as object URLs
    const mediaUrls = new Map();
    const mediaKeys = Object.keys(zip.files).filter((p) => p.startsWith('ppt/media/') && !zip.files[p].dir);
    await Promise.all(
      mediaKeys.map(async (key) => {
        const blob = await zip.file(key).async('blob');
        mediaUrls.set(key, URL.createObjectURL(blob));
      })
    );

    return { zip, slidePaths, slideW, slideH, mediaUrls };
  })().catch((err) => {
    zipCache.delete(url);
    throw err;
  });

  zipCache.set(url, promise);
  return promise;
}

function extractColor(node) {
  if (!node) return null;
  const srgb = firstByLocalName(node, 'srgbClr');
  if (srgb && srgb.getAttribute('val')) {
    return `#${srgb.getAttribute('val')}`;
  }
  return null;
}

export async function renderPptxSlide({
  url,
  pageNumber = 1,
  stageContainer,
  highlights = [],
  activeQuestionId = null,
  onHighlightClick,
}) {
  const deck = await loadPptxDeck(url);
  const totalSlides = deck.slidePaths.length;
  if (!totalSlides) {
    stageContainer.innerHTML = '<p class="text-mute font-mono">No slides found in PPTX.</p>';
    return { numPages: 0, pageNumber: 1 };
  }

  const clamped = Math.max(1, Math.min(pageNumber, totalSlides));
  const slidePath = deck.slidePaths[clamped - 1];
  const slideXml = await deck.zip.file(slidePath).async('text');
  const slideDoc = parseXml(slideXml);

  // Load slide relationships for embedded images
  const slideFile = slidePath.split('/').pop();
  const relsPath = `ppt/slides/_rels/${slideFile}.rels`;
  const relsMap = new Map();
  if (deck.zip.file(relsPath)) {
    const relsDoc = parseXml(await deck.zip.file(relsPath).async('text'));
    getElementsByLocalName(relsDoc, 'Relationship').forEach((rel) => {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      if (id && target) relsMap.set(id, resolveRelTarget('ppt/slides', target));
    });
  }

  const stage = document.createElement('div');
  stage.className = 'pptx-slide';
  stage.style.aspectRatio = `${deck.slideW} / ${deck.slideH}`;

  // Background color if present
  const bgNode = firstByLocalName(slideDoc, 'bg');
  const bgColor = extractColor(bgNode);
  if (bgColor) {
    stage.style.background = bgColor;
  }

  const spTree = firstByLocalName(slideDoc, 'spTree');
  if (spTree) {
    // Render pictures (<p:pic>)
    for (const pic of getElementsByLocalName(spTree, 'pic')) {
      const xfrm = firstByLocalName(pic, 'xfrm');
      const off = xfrm ? firstByLocalName(xfrm, 'off') : null;
      const ext = xfrm ? firstByLocalName(xfrm, 'ext') : null;
      const blip = firstByLocalName(pic, 'blip');
      const rId = blip?.getAttribute('r:embed') || blip?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');
      const mediaPath = rId ? relsMap.get(rId) : null;
      const imgUrl = mediaPath ? deck.mediaUrls.get(mediaPath) : null;
      if (!imgUrl || !off || !ext) continue;

      const img = document.createElement('img');
      img.className = 'pptx-image';
      img.src = imgUrl;
      img.alt = 'Slide image';
      img.style.left = `${(Number(off.getAttribute('x') || 0) / deck.slideW) * 100}%`;
      img.style.top = `${(Number(off.getAttribute('y') || 0) / deck.slideH) * 100}%`;
      img.style.width = `${(Number(ext.getAttribute('cx') || 0) / deck.slideW) * 100}%`;
      img.style.height = `${(Number(ext.getAttribute('cy') || 0) / deck.slideH) * 100}%`;
      stage.appendChild(img);
    }

    // Render text shapes (<p:sp>)
    for (const sp of getElementsByLocalName(spTree, 'sp')) {
      const txBody = firstByLocalName(sp, 'txBody');
      if (!txBody) continue;
      const xfrm = firstByLocalName(sp, 'xfrm');
      const off = xfrm ? firstByLocalName(xfrm, 'off') : null;
      const ext = xfrm ? firstByLocalName(xfrm, 'ext') : null;

      const paragraphs = getElementsByLocalName(txBody, 'p');
      const hasText = paragraphs.some((p) => p.textContent.trim().length > 0);
      if (!hasText) continue;

      const box = document.createElement('div');
      box.className = 'pptx-shape';
      if (off && ext) {
        box.style.left = `${(Number(off.getAttribute('x') || 0) / deck.slideW) * 100}%`;
        box.style.top = `${(Number(off.getAttribute('y') || 0) / deck.slideH) * 100}%`;
        box.style.width = `${(Number(ext.getAttribute('cx') || 0) / deck.slideW) * 100}%`;
        box.style.height = `${(Number(ext.getAttribute('cy') || 0) / deck.slideH) * 100}%`;
      } else {
        box.style.left = '6%';
        box.style.top = '8%';
        box.style.width = '88%';
      }

      // Optional shape fill
      const spPr = firstByLocalName(sp, 'spPr');
      const solidFill = spPr ? firstByLocalName(spPr, 'solidFill') : null;
      const fillColor = extractColor(solidFill);
      if (fillColor && !bgColor) {
        box.style.backgroundColor = fillColor;
      }

      for (const p of paragraphs) {
        const pEl = document.createElement('p');
        const pPr = firstByLocalName(p, 'pPr');
        const algn = pPr?.getAttribute('algn');
        if (algn === 'ctr') pEl.style.textAlign = 'center';
        else if (algn === 'r') pEl.style.textAlign = 'right';

        const lvl = Number(pPr?.getAttribute('lvl') || 0);
        const hasBullet = Boolean(pPr && (firstByLocalName(pPr, 'buChar') || firstByLocalName(pPr, 'buAutoNum')));
        if (hasBullet || lvl > 0) {
          pEl.style.paddingLeft = `${(lvl + 1) * 14}px`;
        }

        const runs = getElementsByLocalName(p, 'r');
        if (runs.length) {
          if (hasBullet) {
            const bul = document.createElement('span');
            bul.textContent = '• ';
            pEl.appendChild(bul);
          }
          for (const r of runs) {
            const t = firstByLocalName(r, 't');
            if (!t || !t.textContent) continue;
            const span = document.createElement('span');
            span.textContent = t.textContent;
            const rPr = firstByLocalName(r, 'rPr');
            if (rPr) {
              const sz = Number(rPr.getAttribute('sz'));
              if (sz) span.style.fontSize = `${Math.max(10, Math.round((sz / 100) * 0.78))}px`;
              if (rPr.getAttribute('b') === '1') span.style.fontWeight = '700';
              if (rPr.getAttribute('i') === '1') span.style.fontStyle = 'italic';
              const col = extractColor(firstByLocalName(rPr, 'solidFill'));
              if (col) span.style.color = col;
            }
            pEl.appendChild(span);
          }
        } else {
          const text = p.textContent.trim();
          if (text) pEl.textContent = (hasBullet ? '• ' : '') + text;
        }
        if (pEl.textContent.trim()) box.appendChild(pEl);
      }

      stage.appendChild(box);
    }
  }

  stageContainer.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'pptx-stage-wrap';
  wrap.appendChild(stage);
  stageContainer.appendChild(wrap);

  // Apply <mark> highlights on the rendered slide text
  if (highlights.length) {
    const questionsLike = [];
    const standaloneLike = [];
    for (const hl of highlights) {
      if (hl.slotClass === 'hl-standalone') {
        standaloneLike.push({ id: hl.highlightId, snippet: hl.snippet, note: hl.title });
      } else {
        const existing = questionsLike.find((q) => q.id === hl.qid) || { id: hl.qid };
        if (!questionsLike.includes(existing)) questionsLike.push(existing);
        if (hl.slotClass === 'hl-source') existing.source_snippet = hl.snippet;
        if (hl.slotClass === 'hl-question') existing.question_snippet = hl.snippet;
        if (hl.slotClass === 'hl-answer') existing.answer_snippet = hl.snippet;
      }
    }
    applyHighlights(stage, { questions: questionsLike, standalone: standaloneLike, activeQuestionId });
    if (onHighlightClick) {
      stage.querySelectorAll('mark[data-hl-slot]').forEach((m) => {
        m.addEventListener('click', (e) => {
          e.stopPropagation();
          onHighlightClick({
            qid: m.dataset.qid || null,
            highlightId: m.dataset.highlightId || null,
            slotClass: m.dataset.hlSlot,
          });
        });
      });
    }
  }

  return { numPages: totalSlides, pageNumber: clamped };
}
