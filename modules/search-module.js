/**
 * Word Search Solver Module for Bomb 2.0
 *
 * Features:
 * 1. 5x5 glyph shape matcher + auto-aligned grid detector (supports BOTH full module screenshots
 *    and cropped/off-center 5x5 grids), backed by Tesseract OCR for unclear cells (e.g. B, I, Q).
 * 2. 628-word game bank (BombLogic.search.MASTER_SEARCH_WORDS), editable & auto-saved cleanly,
 *    with O(1) Set deduplication and room manual synchronization (#searchWordsTextarea).
 * 3. Interactive 5x5 board: instant 1-key overwrite, arrow/backspace navigation, 25-letter paste
 *    into any cell, low-confidence amber highlights, and gold/green word path visualization.
 * 4. Copy All & individual reversed-word labels (e.g. BEST (TSEB)) + Sample grid loader.
 */
(function () {
  'use strict';

  const WORDS_KEY = 'bombvision_search_words_v2';
  const OLD_WORDS_KEY = 'bombvision_search_words';
  try { localStorage.removeItem(OLD_WORDS_KEY); } catch {}

  const SAMPLE_GRIDS = [
    [['W','F','P','N','B'],['C','U','Y','I','E'],['Y','M','R','Y','S'],['E','D','A','S','T'],['E','M','J','T','M']],
    [['H','M','R','C','M'],['V','N','W','O','T'],['P','N','M','E','L'],['G','M','E','J','O'],['X','K','J','F','V']],
    [['Y','D','A','A','G'],['E','N','S','C','T'],['X','O','Z','D','C'],['H','P','R','M','D'],['P','K','H','T','U']]
  ];

  const DIRS = [
    { dr: -1, dc: 0, name: 'Up', arrow: '↑' },
    { dr: 1, dc: 0, name: 'Down', arrow: '↓' },
    { dr: 0, dc: -1, name: 'Left', arrow: '←' },
    { dr: 0, dc: 1, name: 'Right', arrow: '→' },
    { dr: -1, dc: -1, name: 'Up-Left', arrow: '↖' },
    { dr: -1, dc: 1, name: 'Up-Right', arrow: '↗' },
    { dr: 1, dc: -1, name: 'Down-Left', arrow: '↙' },
    { dr: 1, dc: 1, name: 'Down-Right', arrow: '↘' }
  ];

  const COLS = ['A', 'B', 'C', 'D', 'E'];
  const ROWS = ['1', '2', '3', '4', '5'];
  const coord = (r, c) => `${COLS[c]}${ROWS[r]}`;

  function defaultWordsText() {
    return window.BombLogic?.search?.MASTER_SEARCH_WORDS || '';
  }

  function loadWordsText() {
    const def = defaultWordsText();
    try {
      const saved = localStorage.getItem(WORDS_KEY);
      return saved && saved.trim() ? saved : def;
    } catch {
      return def;
    }
  }

  function parseSearchWordList(raw) {
    const tokens = String(raw || '').toUpperCase().split(/[\s,;|]+/);
    const seen = new Set();
    const list = [];
    for (const tok of tokens) {
      const clean = tok.replace(/[^A-Z]/g, '');
      if (clean.length >= 2 && clean.length <= 5 && !seen.has(clean)) {
        seen.add(clean);
        list.push(clean);
      }
    }
    return list;
  }

  // ── Auto-Grid Detector for Cropped / Off-Center Screenshots ──
  function detectAutoGridBounds(data, W, H) {
    if (!data || W < 40 || H < 40) return null;
    const minDim = Math.min(W, H);
    const mask = new Uint8Array(W * H);

    // Bright neutral-white letter ink (ignores gold titles and orange indicator LEDs)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        if (lum >= 155 && sat <= 58) mask[y * W + x] = 1;
      }
    }

    const seen = new Uint8Array(W * H);
    const stack = [];
    const comps = [];
    const minH = Math.max(4, minDim * 0.035);
    const maxH = Math.max(12, minDim * 0.20);

    for (let s = 0; s < W * H; s++) {
      if (!mask[s] || seen[s]) continue;
      let area = 0, bx0 = W, by0 = H, bx1 = -1, by1 = -1;
      stack.push(s);
      seen[s] = 1;
      while (stack.length) {
        const p = stack.pop();
        const x = p % W;
        const y = (p - x) / W;
        area++;
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const q = ny * W + nx;
            if (mask[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
          }
        }
      }
      const bw = bx1 - bx0 + 1;
      const bh = by1 - by0 + 1;
      if (area >= 6 && bh >= minH && bh <= maxH && bw <= bh * 1.55) {
        comps.push({ cx: (bx0 + bx1) / 2, cy: (by0 + by1) / 2, bw, bh, bx0, by0, bx1, by1 });
      }
    }

    if (comps.length < 12) return null;

    // Keep components near the median glyph height
    const heights = comps.map((c) => c.bh).sort((a, b) => a - b);
    const medH = heights[heights.length >> 1];
    const glyphs = comps.filter((c) => c.bh >= medH * 0.68 && c.bh <= medH * 1.38);
    if (glyphs.length < 12) return null;

    // Cluster into 5 rows and 5 cols by trimming 5%-95% span of centers
    const xs = glyphs.map((c) => c.cx).sort((a, b) => a - b);
    const ys = glyphs.map((c) => c.cy).sort((a, b) => a - b);
    const minCx = xs[0], maxCx = xs[xs.length - 1];
    const minCy = ys[0], maxCy = ys[ys.length - 1];
    const spanX = maxCx - minCx;
    const spanY = maxCy - minCy;
    if (spanX < minDim * 0.25 || spanY < minDim * 0.25) return null;

    // Square pitch check (a 5x5 grid has 4 pitches between col 0..4 and row 0..4)
    const pitchX = spanX / 4;
    const pitchY = spanY / 4;
    if (Math.max(pitchX, pitchY) / Math.max(1, Math.min(pitchX, pitchY)) > 1.35) return null;

    const pitch = (pitchX + pitchY) / 2;
    const centerX = (minCx + maxCx) / 2;
    const centerY = (minCy + maxCy) / 2;
    const gridX0 = centerX - 2.5 * pitch;
    const gridY0 = centerY - 2.5 * pitch;
    const gridSize = 5 * pitch;

    return {
      gridX0,
      gridY0,
      gridSize,
      pitch,
      colCenters: [0, 1, 2, 3, 4].map((c) => centerX + (c - 2) * pitch),
      rowCenters: [0, 1, 2, 3, 4].map((r) => centerY + (r - 2) * pitch)
    };
  }

  window.SearchHelper = {
    parseSearchWordList,
    detectAutoGridBounds
  };

  if (typeof document === 'undefined') return;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const searchState = {
    initialized: false,
    grid: Array.from({ length: 5 }, () => Array(5).fill('')),
    confidence: Array.from({ length: 5 }, () => Array(5).fill(100)),
    rawWordsText: loadWordsText(),
    wordList: [],
    foundWords: [],
    allHitCells: new Set(),
    selectedWordIndex: 0,
    sampleIndex: 0,
    image: null,
    ocrProgress: null,
    runId: 0
  };

  function refreshWordList(raw, persist = false) {
    searchState.rawWordsText = raw;
    searchState.wordList = parseSearchWordList(raw);
    if (persist) {
      try { localStorage.setItem(WORDS_KEY, raw); } catch {}
    }
    const cntEl = document.getElementById('srWordCountPill');
    if (cntEl) cntEl.textContent = `${searchState.wordList.length} words`;
  }

  function drawPreviewCell(previewCanvas, r, c, char, isLowConf) {
    if (!previewCanvas) return;
    const pCtx = previewCanvas.getContext('2d');
    const px = c * 45 + 10;
    const py = r * 45 + 10;
    pCtx.fillStyle = isLowConf ? '#261e0c' : '#161b33';
    pCtx.strokeStyle = isLowConf ? '#f5c542' : '#3b82f6';
    pCtx.lineWidth = isLowConf ? 2 : 1.5;
    pCtx.fillRect(px, py, 38, 38);
    pCtx.strokeRect(px, py, 38, 38);

    pCtx.fillStyle = isLowConf ? '#ffd875' : '#ffffff';
    pCtx.font = 'bold 21px Outfit, sans-serif';
    pCtx.textAlign = 'center';
    pCtx.textBaseline = 'middle';
    pCtx.fillText(char || '?', px + 19, py + 20);
  }

  function evaluateShapeOnCanvas(S, img, autoBounds) {
    const iw0 = img.naturalWidth || img.width;
    const ih0 = img.naturalHeight || img.height;
    const nW = 440;
    const nH = autoBounds ? 440 : Math.max(1, Math.round(440 * ih0 / iw0));
    const nCanvas = document.createElement('canvas');
    nCanvas.width = nW;
    nCanvas.height = nH;
    const nCtx = nCanvas.getContext('2d', { willReadFrequently: true });
    nCtx.imageSmoothingQuality = 'high';

    if (autoBounds) {
      // Map detected 5x5 grid bounds directly onto canonical [98..298] x [142..342] in 440x440
      nCtx.fillStyle = '#181c28';
      nCtx.fillRect(0, 0, nW, nH);
      const sx = autoBounds.gridX0;
      const sy = autoBounds.gridY0;
      const sSize = autoBounds.gridSize;
      nCtx.drawImage(img, sx, sy, sSize, sSize, 98, 142, 200, 200);
    } else {
      nCtx.drawImage(img, 0, 0, nW, nH);
    }

    const nData = nCtx.getImageData(0, 0, nW, nH).data;
    let validCount = 0;
    let sureCount = 0;
    let scoreSum = 0;
    const shape = Array.from({ length: 5 }, (_, r) => Array.from({ length: 5 }, (_, c) => {
      const f = S.cellFeature(nData, nW, nH, r, c);
      const m = S.matchGlyph(f, S.SEARCH_GLYPHS);
      if (f) { validCount++; scoreSum += m.score; }
      if (m.sure) sureCount++;
      return { f, m };
    }));

    return {
      aligned: Boolean(autoBounds),
      nCanvas,
      nW,
      nH,
      shape,
      validCount,
      sureCount,
      avgScore: validCount ? scoreSum / validCount : 0
    };
  }

  function setProgress(pct) {
    searchState.ocrProgress = pct;
    const wrap = document.getElementById('srOcrProgressWrap');
    const bar = document.getElementById('srOcrProgressBar');
    if (!wrap || !bar) return;
    if (pct === null) {
      wrap.style.display = 'none';
      bar.style.width = '0%';
    } else {
      wrap.style.display = 'block';
      bar.style.width = `${Math.max(4, Math.min(100, pct))}%`;
    }
  }

  async function runOcrOnSearchImage() {
    const statusEl = document.getElementById('searchOcrStatus');
    const img = searchState.image;
    const S = window.BombLogic?.search;
    if (!img || !S) return;

    const say = (html) => { if (statusEl) statusEl.innerHTML = html; };
    const runId = ++searchState.runId;
    const stale = () => runId !== searchState.runId;

    const previewCanvas = document.getElementById('searchOcrPreviewCanvas');
    const previewLabel = document.getElementById('searchOcrPreviewLabel');
    if (previewCanvas) {
      previewCanvas.width = 240;
      previewCanvas.height = 240;
      const pCtx = previewCanvas.getContext('2d');
      pCtx.fillStyle = '#0e1119';
      pCtx.fillRect(0, 0, 240, 240);
      if (previewLabel) previewLabel.style.display = 'block';
      previewCanvas.style.display = 'inline-block';
    }

    const syncView = () => {
      updateGridInputs();
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 5; c++) {
          const ch = searchState.grid[r][c];
          const low = (searchState.confidence[r][c] || 0) < 65 || !ch || ch === '?' || ch === '…';
          drawPreviewCell(previewCanvas, r, c, ch || '?', low);
        }
      }
      solveSearch();
    };

    // 1. Try canonical 440x440 layout first; if sparse, auto-detect cropped/off-center 5x5 grid
    let evalRes = evaluateShapeOnCanvas(S, img, null);
    if (evalRes.sureCount < 14 && (evalRes.validCount < 22 || evalRes.avgScore < 0.72)) {
      const iw0 = img.naturalWidth || img.width;
      const ih0 = img.naturalHeight || img.height;
      const probeCanvas = document.createElement('canvas');
      probeCanvas.width = iw0;
      probeCanvas.height = ih0;
      const pCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
      pCtx.drawImage(img, 0, 0, iw0, ih0);
      const rawData = pCtx.getImageData(0, 0, iw0, ih0).data;
      const autoBounds = detectAutoGridBounds(rawData, iw0, ih0);
      if (autoBounds) {
        const autoRes = evaluateShapeOnCanvas(S, img, autoBounds);
        if (autoRes.sureCount > evalRes.sureCount || autoRes.avgScore > evalRes.avgScore + 0.05) {
          evalRes = autoRes;
        }
      }
    }

    const { shape, aligned } = evalRes;
    const unsureCells = [];
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const cell = shape[r][c];
        if (cell.m.sure) {
          searchState.grid[r][c] = cell.m.letter;
          searchState.confidence[r][c] = Math.round(cell.m.score * 100);
        } else {
          searchState.grid[r][c] = '…';
          searchState.confidence[r][c] = 0;
          unsureCells.push([r, c]);
        }
      }
    }

    syncView();

    if (!unsureCells.length) {
      setProgress(null);
      say(`<span style="color:var(--green, #3ddc84);">✓ Read all 25 letters by shape${aligned ? ' (auto-aligned grid)' : ''}.</span>`);
      return;
    }

    setProgress(8);
    say(`<span style="color:var(--accent-bright, #ffd875);">Reading ${unsureCells.length} unclear cell${unsureCells.length > 1 ? 's' : ''} with OCR…</span>`);

    let worker;
    try {
      worker = await S.ensureOCRWorker((m) => {
        if (stale() || !m) return;
        if (m.status === 'loading language traineddata') {
          const pct = Math.round((m.progress || 0) * 100);
          setProgress(Math.max(8, Math.round(pct * 0.2)));
          say(`<span style="color:var(--accent-bright, #ffd875);">📡 Loading OCR model… ${pct}%</span>`);
        }
      });
    } catch (err) {
      if (stale()) return;
      for (const [r, c] of unsureCells) {
        searchState.grid[r][c] = shape[r][c].m.letter || '';
        searchState.confidence[r][c] = Math.round((shape[r][c].m.score || 0) * 100);
      }
      setProgress(null);
      syncView();
      say(`<span style="color:var(--accent-bright, #ffd875);">⚠ OCR unavailable (${esc(err.message)}). Unclear cells show best shape guess (highlighted).</span>`);
      return;
    }
    if (stale()) return;

    // Build working source canvas (either canonical aligned 440x440 upscaled to 880x880, or native image <= 1200)
    let workCanvas;
    if (aligned) {
      workCanvas = document.createElement('canvas');
      workCanvas.width = 880;
      workCanvas.height = 880;
      const wCtx = workCanvas.getContext('2d');
      wCtx.imageSmoothingQuality = 'high';
      wCtx.drawImage(evalRes.nCanvas, 0, 0, 880, 880);
    } else {
      const iw0 = img.naturalWidth || img.width;
      const ih0 = img.naturalHeight || img.height;
      const scl = Math.min(1, 1200 / Math.max(iw0, ih0));
      workCanvas = document.createElement('canvas');
      workCanvas.width = Math.round(iw0 * scl);
      workCanvas.height = Math.round(ih0 * scl);
      workCanvas.getContext('2d').drawImage(img, 0, 0, workCanvas.width, workCanvas.height);
    }

    const iw = workCanvas.width;
    const ih = workCanvas.height;
    const { rowCenters, colCenters, cellW, cellH } = S.getSearchGrid(iw, ih);
    const UPSCALE = 8;
    const CROP = 0.90;
    const PAD_PX = 24;
    let finished = 0;

    const readOne = async (r, c) => {
      const cW = Math.round(cellW * CROP);
      const cH = Math.round(cellH * CROP);
      const sx = Math.max(0, Math.round(colCenters[c] - cW / 2));
      const sy = Math.max(0, Math.round(rowCenters[r] - cH / 2));
      const sw = Math.min(iw - sx, cW);
      const sh = Math.min(ih - sy, cH);

      if (sw < 4 || sh < 4) {
        searchState.grid[r][c] = shape[r][c].m.letter || '';
        searchState.confidence[r][c] = 0;
        finished++;
        return;
      }

      const cellCanvas = document.createElement('canvas');
      const cellCtx = cellCanvas.getContext('2d');
      const padCanvas = document.createElement('canvas');
      const padCtx = padCanvas.getContext('2d');
      cellCanvas.width = sw * UPSCALE;
      cellCanvas.height = sh * UPSCALE;
      cellCtx.imageSmoothingEnabled = true;
      cellCtx.imageSmoothingQuality = 'high';

      const preparePad = (mode) => {
        cellCtx.drawImage(workCanvas, sx, sy, sw, sh, 0, 0, cellCanvas.width, cellCanvas.height);
        S.preprocessCellCanvas(cellCtx, cellCanvas.width, cellCanvas.height, mode, 1);
        padCanvas.width = cellCanvas.width + PAD_PX * 2;
        padCanvas.height = cellCanvas.height + PAD_PX * 2;
        padCtx.fillStyle = '#FFFFFF';
        padCtx.fillRect(0, 0, padCanvas.width, padCanvas.height);
        padCtx.drawImage(cellCanvas, PAD_PX, PAD_PX);
        return padCanvas;
      };

      // Fast path first (`recognizeCell` PSM 10/6), escalate to 4-mode consensus if low confidence
      preparePad('otsu');
      let rec = typeof S.recognizeCell === 'function'
        ? await S.recognizeCell(worker, padCanvas)
        : await S.recognizeCellConsensus(worker, padCanvas);
      if (stale()) return;

      if ((rec.letter === '?' || rec.confidence < 65) && typeof S.recognizeCellConsensus === 'function') {
        const cons = await S.recognizeCellConsensus(worker, padCanvas);
        if (stale()) return;
        if (cons.letter !== '?' && cons.confidence >= rec.confidence) rec = cons;
      }

      if (rec.letter === '?' || rec.confidence < 40) {
        preparePad('adaptive');
        const retry = await S.recognizeCellConsensus(worker, padCanvas);
        if (stale()) return;
        if (retry.letter !== '?' && retry.confidence > rec.confidence) rec = retry;
      }

      const combined = S.combineGlyphOcr(shape[r][c].f, shape[r][c].m, rec.letter, S.SEARCH_GLYPHS);
      searchState.grid[r][c] = combined === '?' ? '' : combined;
      searchState.confidence[r][c] = combined === rec.letter ? rec.confidence : Math.round((shape[r][c].m.score || 0.5) * 100);

      finished++;
      setProgress(20 + Math.round((finished / unsureCells.length) * 80));
      syncView();
    };

    await Promise.all(unsureCells.map(([r, c]) => readOne(r, c)));
    if (stale()) return;

    setProgress(null);
    syncView();

    const filled = searchState.grid.flat().filter((ch) => ch && ch !== '?' && ch !== '…').length;
    const lowCount = searchState.confidence.flat().filter((cf) => cf < 65).length;
    if (filled === 25 && lowCount === 0) {
      say(`<span style="color:var(--green, #3ddc84);">✓ Complete${aligned ? ' (auto-aligned)' : ''}: ${25 - unsureCells.length} shape, ${unsureCells.length} OCR.</span>`);
    } else if (filled === 25) {
      say(`<span style="color:var(--accent-bright, #ffd875);">✓ Read 25/25 letters — check amber highlighted cell${lowCount > 1 ? 's' : ''}.</span>`);
    } else {
      say(`<span style="color:var(--accent-bright, #ffd875);">⚠ Read ${filled}/25 letters — fill any empty cells on the grid.</span>`);
    }
  }

  // ── Word Search Solver ───────────────────────────────────────
  function solveSearch() {
    const S = window.BombLogic?.search;
    if (!S) return;

    const cleanGrid = searchState.grid.map((row) => row.map((ch) => (/^[A-Z]$/.test(ch) ? ch : '')));
    const wordsStr = searchState.wordList.join(' ');
    const { foundMatches, hitCells } = S.solveWordSearch(cleanGrid, wordsStr);

    const matches = foundMatches.map((m) => {
      const [r0, c0] = m.path[0];
      const [r1, c1] = m.path[m.path.length - 1];
      const dir = DIRS.find((d) => d.dr === Math.sign(r1 - r0) && d.dc === Math.sign(c1 - c0)) || DIRS[3];
      return {
        word: m.word,
        revBoardStr: m.revBoardStr || m.word.split('').reverse().join(''),
        isRev: Boolean(m.isRev),
        dirName: dir.name,
        arrow: dir.arrow,
        startCoord: coord(r0, c0),
        endCoord: coord(r1, c1),
        cells: m.path.map(([r, c]) => ({ r, c }))
      };
    });

    // Prefer longer words first, then alphabetical
    matches.sort((a, b) => (b.word.length - a.word.length) || a.word.localeCompare(b.word));

    searchState.foundWords = matches;
    searchState.allHitCells = hitCells || new Set();
    if (searchState.selectedWordIndex >= matches.length) searchState.selectedWordIndex = 0;

    renderAnswerCard();
    highlightSelectedWordOnGrid();
  }

  // ── Styles ───────────────────────────────────────────────────
  function injectStyles() {
    if (document.getElementById('searchSolverStyles')) return;
    const style = document.createElement('style');
    style.id = 'searchSolverStyles';
    style.textContent = `
      .sr-shell { max-width: 1080px; margin: 0 auto 30px; background: var(--bg-card, #151924); border: 1px solid var(--border, #232938); border-radius: var(--radius-xl, 18px); padding: var(--pad-shell, 24px); color: var(--text, #e6ebf4); font-family: var(--font-sans, 'Inter', system-ui, sans-serif); box-shadow: var(--shadow-md, 0 12px 40px rgba(0,0,0,0.45)); }
      .sr-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 18px; padding-bottom: 14px; border-bottom: 1px solid var(--border, #232938); }
      .sr-title { font-family: var(--font-display, 'Outfit', sans-serif); font-size: 24px; font-weight: 800; color: var(--accent-bright, #ffd875); display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .sr-pill { font-family: var(--font-mono, monospace); font-size: 11.5px; font-weight: 700; color: var(--text-dim, #9aa6be); background: var(--bg-surface, #0e1119); padding: 3px 10px; border-radius: 99px; border: 1px solid var(--border, #232938); }
      .sr-head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
      .sr-layout { display: grid; grid-template-columns: minmax(0, 355px) minmax(0, 1fr); gap: 22px; align-items: start; }
      .sr-layout > * { min-width: 0; }
      @media (max-width: 860px) { .sr-layout { grid-template-columns: minmax(0, 1fr); } }
      @media (max-width: 540px) { .sr-shell { padding: 14px; } }
      .sr-card { background: var(--bg-surface, #0e1119); border: 1px solid var(--border, #232938); border-radius: 14px; padding: 16px; }
      .sr-card-title { font-family: var(--font-mono, monospace); font-size: 12px; font-weight: 800; color: var(--accent-bright, #ffd875); margin-bottom: 12px; text-transform: uppercase; letter-spacing: 0.8px; display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
      .sr-dropzone { border: 1.5px dashed var(--accent-border, rgba(245,197,66,0.42)); border-radius: 12px; padding: 20px 14px; text-align: center; cursor: pointer; background: var(--bg-card, rgba(255,255,255,0.02)); transition: all 0.2s; margin-bottom: 12px; }
      .sr-dropzone:hover, .sr-dropzone.dragover { border-color: var(--accent, #f5c542); background: var(--accent-dim, rgba(245,197,66,0.1)); }
      .sr-progress-wrap { display: none; height: 4px; background: var(--border, #232938); border-radius: 99px; overflow: hidden; margin-bottom: 8px; }
      .sr-progress-bar { height: 100%; width: 0%; background: var(--accent, #f5c542); transition: width 0.2s ease; }
      .sr-grid-container { display: grid; grid-template-columns: repeat(5, 52px); grid-template-rows: repeat(5, 52px); gap: 7px; justify-content: center; margin: 12px 0; }
      @media (max-width: 420px) {
        .sr-grid-container { grid-template-columns: repeat(5, 44px); grid-template-rows: repeat(5, 44px); gap: 5px; }
        .sr-grid-cell { width: 44px !important; height: 44px !important; font-size: 20px !important; }
      }
      .sr-grid-cell { width: 52px; height: 52px; background: var(--bg-input, #14182b); border: 2px solid var(--border-strong, #2c3354); border-radius: 10px; color: var(--text-strong, #fff); font-family: var(--font-display, 'Outfit', monospace); font-size: 24px; font-weight: 900; text-align: center; text-transform: uppercase; outline: none; transition: all 0.14s; padding: 0; }
      .sr-grid-cell:focus { border-color: var(--accent, #f5c542); box-shadow: 0 0 0 3px var(--accent-dim, rgba(245,197,66,0.22)); }
      .sr-grid-cell.low-conf { border-color: var(--accent, #f5c542); background: var(--accent-dim, rgba(245,197,66,0.12)); }
      .sr-grid-cell.highlight-other { border-color: rgba(61, 220, 132, 0.45); background: rgba(61, 220, 132, 0.10); }
      .sr-grid-cell.highlight-start { background: rgba(245, 197, 66, 0.22) !important; border: 2.5px solid var(--accent, #f5c542) !important; color: var(--accent-bright, #ffd875) !important; box-shadow: 0 0 14px rgba(245, 197, 66, 0.45) !important; transform: scale(1.05); z-index: 2; }
      .sr-grid-cell.highlight-word { background: rgba(34, 197, 94, 0.22) !important; border: 2.5px solid var(--green, #22c55e) !important; color: var(--green, #4ade80) !important; box-shadow: 0 0 12px rgba(34, 197, 94, 0.35) !important; transform: scale(1.04); z-index: 2; }
      .sr-match-card { background: var(--bg-card, #11142e); border: 1.5px solid var(--border, #222956); border-radius: 12px; padding: 12px 15px; cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: 10px; transition: all 0.15s; }
      .sr-match-card:hover { border-color: var(--accent, #ffd875); transform: translateY(-1px); }
      .sr-match-card.selected { background: var(--green-dim, rgba(34,197,94,0.12)); border-color: var(--green, #22c55e); box-shadow: 0 0 14px rgba(34,197,94,0.2); }
      .sr-word-badge { font-size: 30px; font-weight: 900; color: var(--green, #22c55e); font-family: var(--font-display, 'Outfit', monospace); letter-spacing: 1.5px; }
      .sr-textarea { width: 100%; background: var(--bg-input, #090a16); border: 1px solid var(--border-strong, #222956); color: var(--text-strong, #ffd875); font-family: var(--font-mono, monospace); font-size: 12px; line-height: 1.5; padding: 10px; border-radius: 8px; outline: none; resize: vertical; box-sizing: border-box; }
      .sr-textarea:focus { border-color: var(--accent, #ffd875); }
      .sr-btn { background: var(--bg-elevated, #1c2042); border: 1px solid var(--border-strong, #343864); color: var(--text, #e2e8f0); padding: 7px 12px; border-radius: 8px; font-weight: 700; font-size: 12.5px; cursor: pointer; transition: all 0.15s; font-family: inherit; }
      .sr-btn:hover { border-color: var(--accent, #ffd875); color: var(--accent-bright, #fff); }
      .sr-btn.primary { background: var(--accent, #ffd875); border-color: var(--accent, #ffd875); color: #080914; font-weight: 800; }
      .sr-btn.gold { background: var(--accent-dim, rgba(245,197,66,0.14)); border-color: var(--accent-border, rgba(245,197,66,0.45)); color: var(--accent-bright, #ffd875); }
    `;
    document.head.appendChild(style);
  }

  function renderUI() {
    const section = document.getElementById('searchSection');
    if (!section) return;

    refreshWordList(searchState.rawWordsText, false);

    section.innerHTML = `
      <div class="sr-shell">
        <div class="sr-head">
          <div class="sr-title">
            <span>🔍</span> Word Search Solver
            <span class="sr-pill">5×5 Grid · 8 Directions</span>
            <span class="sr-pill" id="srWordCountPill">${searchState.wordList.length} words</span>
          </div>
          <div class="sr-head-actions">
            <button type="button" class="sr-btn" onclick="window.resetSearchGrid()">Clear</button>
            <button type="button" class="sr-btn gold" onclick="window.loadSampleSearchGrid()">⚡ Sample</button>
            <button type="button" class="sr-btn" onclick="window.resetSearchWords()">↻ Restore Words</button>
          </div>
        </div>

        <div class="sr-layout">
          <div>
            <div class="sr-card" style="margin-bottom:16px;">
              <div class="sr-card-title">
                <span>Upload / Paste Screenshot</span>
                <button type="button" class="sr-btn" style="padding:3px 9px; font-size:11px;" onclick="window.resetSearchGrid()">Clear</button>
              </div>

              <div id="srDropzone" class="sr-dropzone" onclick="window.openSearchFileDialog()">
                <input type="file" id="srFileInput" accept="image/*" style="display:none;" onchange="window.handleSearchFile(this)">
                <div style="font-size:28px; margin-bottom:4px;">🔍</div>
                <div style="font-weight:700; font-size:13.5px; color:var(--text-strong, #fff); margin-bottom:2px;">Click, drop or paste 5×5 Search screenshot</div>
                <div style="font-size:12px; color:var(--text-dim, #94a3b8);">Supports full module cards &amp; cropped 5×5 grids · <kbd style="background:var(--bg-elevated, #1e2246); padding:1px 6px; border-radius:4px; color:var(--accent-bright, #ffd875);">Ctrl+V</kbd></div>
              </div>

              <div id="srOcrProgressWrap" class="sr-progress-wrap"><div id="srOcrProgressBar" class="sr-progress-bar"></div></div>
              <div id="searchOcrStatus" style="font-size:12.5px; font-weight:700; text-align:center; margin-bottom:8px;"></div>

              <div id="srPreviewWrapper" style="display:none; text-align:center; margin-bottom:6px;">
                <canvas id="searchImageCanvas" style="max-width:100%; border-radius:8px; border:1px solid var(--border, #282d58); max-height:170px;"></canvas>
                <div id="searchOcrPreviewLabel" style="font-size:11px; color:var(--text-dim, #94a3b8); margin-top:6px; display:none;">Detected Grid Cells (amber = verify):</div>
                <canvas id="searchOcrPreviewCanvas" style="max-width:100%; border-radius:6px; border:1px solid var(--border, #333); display:none; margin-top:4px;"></canvas>
              </div>
            </div>

            <div class="sr-card">
              <div class="sr-card-title">
                <span>Target Word Bank</span>
                <button type="button" class="sr-btn" style="padding:3px 9px; font-size:11px;" onclick="window.resetSearchWords()">Reset Default</button>
              </div>
              <div style="font-size:11.5px; color:var(--text-dim, #94a3b8); margin-bottom:8px;">
                Auto-saved &amp; synced in rooms. Edit or paste custom words anytime:
              </div>
              <textarea id="searchWordsTextarea" class="sr-textarea" rows="7" spellcheck="false" oninput="window.handleWordsTextareaChange(this)">${esc(searchState.rawWordsText)}</textarea>
            </div>
          </div>

          <div>
            <div id="searchAnswerContainer" style="margin-bottom:16px;"></div>

            <div class="sr-card" style="text-align:center;">
              <div class="sr-card-title" style="justify-content:center;">
                <span>5×5 Letter Grid</span>
              </div>
              <div style="font-size:12px; color:var(--text-dim, #94a3b8); margin-bottom:8px;">
                Type any cell, paste 25 letters directly, or drop a screenshot anywhere in this card:
              </div>
              <div class="sr-grid-container" id="srGridWrapper"></div>
              <div style="margin-top:12px; display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
                <button type="button" class="sr-btn primary" onclick="window.solveSearchManual()">⚡ Find Words</button>
                <button type="button" class="sr-btn" onclick="window.clearSearchLetters()">Clear Letters</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    setupDropzone();
    setupGlobalPaste();
    renderGridInputs();
    solveSearch();
  }

  function setupDropzone() {
    const dropzone = document.getElementById('srDropzone');
    if (!dropzone || dropzone.dataset.srDropReady) return;
    dropzone.dataset.srDropReady = '1';

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('dragover');
    });
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('dragover');
      const file = [...(e.dataTransfer?.files || [])].find((f) => !f.type || f.type.startsWith('image/'));
      if (file) processSearchImageFile(file);
    });
  }

  function setupGlobalPaste() {
    if (window.__searchPasteWired) return;
    window.__searchPasteWired = true;
    document.addEventListener('paste', (e) => {
      const section = document.getElementById('searchSection');
      if (!section || !section.classList.contains('active')) return;
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.type && item.type.startsWith('image/')) {
          e.preventDefault();
          const file = item.getAsFile();
          if (file) processSearchImageFile(file);
          break;
        }
      }
    });
  }

  function processSearchImageFile(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        searchState.image = img;
        const previewWrapper = document.getElementById('srPreviewWrapper');
        const canvas = document.getElementById('searchImageCanvas');
        if (previewWrapper && canvas) {
          previewWrapper.style.display = 'block';
          canvas.width = img.naturalWidth || img.width;
          canvas.height = img.naturalHeight || img.height;
          canvas.getContext('2d').drawImage(img, 0, 0);
        }
        runOcrOnSearchImage();
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function renderGridInputs() {
    const wrapper = document.getElementById('srGridWrapper');
    if (!wrapper) return;
    let html = '';
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const val = searchState.grid[r][c] || '';
        html += `<input type="text" class="sr-grid-cell" id="srCell-${r}-${c}" data-r="${r}" data-c="${c}" value="${esc(val)}" autocomplete="off" spellcheck="false" onfocus="this.select()" oninput="window.handleCellInput(this, ${r}, ${c})" onkeydown="window.handleCellKey(event, ${r}, ${c})" onpaste="window.handleSearchCellPaste(event, ${r}, ${c})">`;
      }
    }
    wrapper.innerHTML = html;
  }

  function updateGridInputs() {
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const el = document.getElementById(`srCell-${r}-${c}`);
        if (!el) continue;
        const val = searchState.grid[r][c] || '';
        if (el.value !== val) el.value = val;
        const conf = searchState.confidence[r][c];
        const isLow = conf < 65 || val === '…' || val === '?';
        el.classList.toggle('low-conf', Boolean(isLow));
      }
    }
  }

  function renderAnswerCard() {
    const container = document.getElementById('searchAnswerContainer');
    if (!container) return;

    const matches = searchState.foundWords;
    if (!matches || !matches.length) {
      container.innerHTML = `
        <div style="background:var(--accent-dim, rgba(255,216,117,0.06)); border:1px solid var(--border-strong, #282d58); border-radius:14px; padding:18px; text-align:center; color:var(--text-dim, #94a3b8);">
          <div style="font-size:15.5px; font-weight:700; color:var(--accent-bright, #ffd875); margin-bottom:4px;">No words matched yet</div>
          <div style="font-size:12px;">Drop/paste a Word Search screenshot or type letters in the 5×5 grid.</div>
        </div>
      `;
      return;
    }

    const selectedIdx = Math.min(searchState.selectedWordIndex, matches.length - 1);
    const primary = matches[selectedIdx];
    const uniq = [...new Set(matches.map((m) => m.word))];
    const allWords = uniq.join(' ');
    const revTag = primary.isRev && primary.revBoardStr !== primary.word ? ` (${primary.revBoardStr})` : '';

    let html = `
      <div style="background:var(--green-dim, rgba(34,197,94,0.12)); border:2px solid var(--green, #22c55e); border-radius:16px; padding:18px; margin-bottom:12px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;">
          <div style="font-size:11px; font-weight:800; color:var(--accent-bright, #ffd875); letter-spacing:1.2px; text-transform:uppercase;">
            FOUND ${uniq.length} WORD${uniq.length === 1 ? '' : 'S'} (${searchState.wordList.length} IN BANK)
          </div>
          <span style="font-size:11.5px; font-weight:700; color:var(--text-strong, #fff); background:var(--bg-surface, #0e1119); padding:3px 10px; border-radius:6px; border:1px solid var(--green-border, rgba(34,197,94,0.45));">
            ${primary.startCoord} ${primary.arrow} ${primary.endCoord}
          </span>
        </div>

        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px;">
          <div>
            <div class="sr-word-badge">${esc(primary.word)}${revTag ? `<span style="font-size:16px; color:var(--text-dim); margin-left:8px;">${esc(revTag)}</span>` : ''}</div>
            <div style="font-size:14px; font-weight:700; color:var(--text, #cbd5e1); margin-top:2px;">
              Starts <strong style="color:var(--accent-bright, #ffd875);">${primary.startCoord}</strong>
              ➔ <span style="color:var(--green, #22c55e); font-weight:800;">${primary.dirName} ${primary.arrow}</span>
              ➔ Ends <strong style="color:var(--accent-bright, #ffd875);">${primary.endCoord}</strong>
            </div>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="sr-btn primary" onclick="window.copySearchValue(this, '${esc(allWords)}', '📋 Copy All (${uniq.length})')" title="${esc(allWords)}">
              📋 Copy All (${uniq.length})
            </button>
            <button type="button" class="sr-btn" onclick="window.copySearchValue(this, '${esc(primary.word)}', '📋 Copy Word')">
              📋 Copy Word
            </button>
          </div>
        </div>
      </div>
    `;

    if (matches.length > 1) {
      html += `
        <div style="font-size:11.5px; font-weight:800; color:var(--accent-bright, #ffd875); text-transform:uppercase; letter-spacing:0.8px; margin-bottom:8px;">
          All Matched Words (${matches.length} hits — click to highlight path):
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(195px, 1fr)); gap:8px;">
          ${matches.map((m, idx) => {
            const isSel = idx === selectedIdx;
            const rTag = m.isRev && m.revBoardStr !== m.word ? ` (${m.revBoardStr})` : '';
            return `
              <div class="sr-match-card ${isSel ? 'selected' : ''}" onclick="window.selectMatchedWord(${idx})">
                <div style="min-width:0;">
                  <div style="font-size:18px; font-weight:900; color:${isSel ? 'var(--green, #22c55e)' : 'var(--text-strong, #fff)'}; font-family:var(--font-display, 'Outfit', monospace);">
                    ${esc(m.word)}<span style="font-size:11px; color:var(--text-dim); font-weight:600;">${esc(rTag)}</span>
                  </div>
                  <div style="font-size:11px; color:var(--text-dim, #94a3b8);">${m.word.length} letters · ${m.dirName}</div>
                </div>
                <div style="text-align:right; flex-shrink:0;">
                  <div style="font-size:13px; font-weight:800; color:var(--accent-bright, #ffd875);">${m.startCoord} ${m.arrow}</div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    container.innerHTML = html;
  }

  function highlightSelectedWordOnGrid() {
    document.querySelectorAll('.sr-grid-cell').forEach((cell) => {
      cell.classList.remove('highlight-start', 'highlight-word', 'highlight-other');
    });

    if (searchState.allHitCells && searchState.allHitCells.size) {
      searchState.allHitCells.forEach((key) => {
        const [r, c] = key.split('_');
        document.getElementById(`srCell-${r}-${c}`)?.classList.add('highlight-other');
      });
    }

    const matches = searchState.foundWords;
    if (!matches || !matches.length) return;
    const selectedIdx = Math.min(searchState.selectedWordIndex, matches.length - 1);
    const selected = matches[selectedIdx];
    selected.cells.forEach((pos, i) => {
      const el = document.getElementById(`srCell-${pos.r}-${pos.c}`);
      if (!el) return;
      el.classList.remove('highlight-other');
      el.classList.add(i === 0 ? 'highlight-start' : 'highlight-word');
    });
  }

  // ── Global Controllers ───────────────────────────────────────
  window.openSearchFileDialog = () => document.getElementById('srFileInput')?.click();

  window.handleSearchFile = function (input) {
    const file = input.files && input.files[0];
    if (file) processSearchImageFile(file);
    input.value = '';
  };

  window.handleWordsTextareaChange = function (textarea) {
    refreshWordList(textarea.value, true);
    solveSearch();
  };

  window.resetSearchWords = function () {
    const def = defaultWordsText();
    const textarea = document.getElementById('searchWordsTextarea');
    if (textarea) textarea.value = def;
    refreshWordList(def, true);
    solveSearch();
    window.BombUI?.toast(`Restored ${searchState.wordList.length} default words`, 'ok', 1800);
  };

  window.loadSampleSearchGrid = function () {
    const idx = searchState.sampleIndex % SAMPLE_GRIDS.length;
    searchState.sampleIndex = (idx + 1) % SAMPLE_GRIDS.length;
    searchState.runId++;
    searchState.grid = SAMPLE_GRIDS[idx].map((row) => [...row]);
    searchState.confidence = Array.from({ length: 5 }, () => Array(5).fill(100));
    setProgress(null);
    updateGridInputs();
    solveSearch();
    window.BombUI?.toast(`Loaded sample grid #${idx + 1}`, 'info', 1600);
  };

  window.selectMatchedWord = function (idx) {
    searchState.selectedWordIndex = idx;
    renderAnswerCard();
    highlightSelectedWordOnGrid();
  };

  window.handleCellInput = function (input, r, c) {
    const clean = input.value.toUpperCase().replace(/[^A-Z]/g, '');
    const ch = clean.slice(-1);
    input.value = ch;
    searchState.grid[r][c] = ch;
    searchState.confidence[r][c] = 100;
    input.classList.remove('low-conf');

    if (ch) {
      if (c < 4) document.getElementById(`srCell-${r}-${c + 1}`)?.focus();
      else if (r < 4) document.getElementById(`srCell-${r + 1}-0`)?.focus();
    }
    solveSearch();
  };

  window.handleSearchCellPaste = function (e, r, c) {
    const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
    const letters = text.toUpperCase().replace(/[^A-Z]/g, '');
    if (!letters || letters.length <= 1) return; // let normal single-letter paste happen
    e.preventDefault();
    let idx = 0;
    for (let pr = r; pr < 5 && idx < letters.length; pr++) {
      const startC = pr === r ? c : 0;
      for (let pc = startC; pc < 5 && idx < letters.length; pc++) {
        searchState.grid[pr][pc] = letters[idx++];
        searchState.confidence[pr][pc] = 100;
      }
    }
    updateGridInputs();
    solveSearch();
  };

  window.handleCellKey = function (e, r, c) {
    if (e.key === 'Backspace' && !e.target.value) {
      if (c > 0) document.getElementById(`srCell-${r}-${c - 1}`)?.focus();
      else if (r > 0) document.getElementById(`srCell-${r - 1}-4`)?.focus();
    } else if (e.key === 'ArrowRight' && c < 4) {
      document.getElementById(`srCell-${r}-${c + 1}`)?.focus();
    } else if (e.key === 'ArrowLeft' && c > 0) {
      document.getElementById(`srCell-${r}-${c - 1}`)?.focus();
    } else if (e.key === 'ArrowDown' && r < 4) {
      document.getElementById(`srCell-${r + 1}-${c}`)?.focus();
    } else if (e.key === 'ArrowUp' && r > 0) {
      document.getElementById(`srCell-${r - 1}-${c}`)?.focus();
    }
  };

  window.clearSearchLetters = function () {
    searchState.runId++;
    searchState.grid = Array.from({ length: 5 }, () => Array(5).fill(''));
    searchState.confidence = Array.from({ length: 5 }, () => Array(5).fill(100));
    setProgress(null);
    updateGridInputs();
    solveSearch();
  };

  window.resetSearchGrid = function () {
    searchState.runId++;
    searchState.grid = Array.from({ length: 5 }, () => Array(5).fill(''));
    searchState.confidence = Array.from({ length: 5 }, () => Array(5).fill(100));
    searchState.foundWords = [];
    searchState.allHitCells = new Set();
    searchState.image = null;
    setProgress(null);

    const preview = document.getElementById('srPreviewWrapper');
    if (preview) preview.style.display = 'none';
    const status = document.getElementById('searchOcrStatus');
    if (status) status.textContent = '';

    updateGridInputs();
    renderAnswerCard();
    highlightSelectedWordOnGrid();
  };

  window.copySearchValue = function (btn, text, origLabel) {
    if (!text) return;
    if (window.ModuleKit && typeof window.ModuleKit.copyText === 'function') {
      window.ModuleKit.copyText(text, btn, origLabel);
      return;
    }
    const done = () => {
      if (!btn) return;
      btn.textContent = '✓ Copied!';
      setTimeout(() => { btn.textContent = origLabel; }, 1400);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => {});
    }
  };

  window.solveSearchManual = function () {
    solveSearch();
  };

  window.initSearchModule = function () {
    injectStyles();
    renderUI();
    searchState.initialized = true;
    try { window.BombLogic?.search?.preWarmOCR?.(); } catch {}
  };
})();
