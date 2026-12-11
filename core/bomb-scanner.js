/**
 * Bomb Overview Auto-Detector, Top-Bar Countdown Timer & 30s Needy Reminder
 * Reuses the shared BombLogic.search Tesseract v5 worker pipeline to scan
 * a full bomb grid screenshot, detect red/green LEDs, red Battery borders,
 * optional timer footer, and open all matching modules (including duplicates)
 * into Continuous Workspace View.
 */
(function () {
  'use strict';

  // Canonical mapping from bomb card headers -> BombRegistry section & metadata
  const TITLE_MAP = [
    { keys: ['PIPES', 'PIPE'], sectionId: 'pipesSection', label: 'Pipes' },
    { keys: ['SWITCHES', 'SWITCH'], sectionId: 'switchesSection', label: 'Switches' },
    { keys: ['KNOBS', 'KNOB'], sectionId: 'knobsSection', label: 'Knobs', needy: true },
    { keys: ['SEARCH', 'WORD SEARCH', 'WORDSEARCH'], sectionId: 'searchSection', label: 'Word Search' },
    { keys: ['THE EYE', 'EYE'], sectionId: null, label: 'The Eye (Needy / Order)', needy: true, infoOnly: true },
    { keys: ['PRESSURE', 'VALVE'], sectionId: null, label: 'Pressure (Needy)', needy: true, infoOnly: true },
    { keys: ['BALANCE', 'CHEMISTRY'], sectionId: null, label: 'Balance (Chemistry)', infoOnly: true },
    { keys: ['ECHO'], sectionId: null, label: 'Echo', infoOnly: true },
    { keys: ['BLUESCREEN', 'BLUE SCREEN'], sectionId: 'bluescreenSection', label: 'Bluescreen', needy: true },
    { keys: ['QUEENS', 'QUEEN', 'N-QUEEN', 'NQUEEN', 'N QUEENS', 'STAR BATTLE'], sectionId: 'nqueenSection', label: 'N-Queen & Star Battle' },
    { keys: ['LIMBO'], sectionId: 'limboSection', label: 'Limbo' },
    { keys: ['MEMORY'], sectionId: 'memorySection', label: 'Memory' },
    { keys: ['MINES', 'MINESWEEPER'], sectionId: 'minesweeperSection', label: 'Minesweeper' },
    { keys: ['WIRE SEQUENCES', 'WIRE SEQUENCE', 'WIRE SEQ', 'WIRES SEQ'], sectionId: 'wiresSection', label: 'Wire Sequences' },
    { keys: ['WIRE PLACEMENT', 'WIRE PLACEMENTS', 'WIRES PLACEMENT'], sectionId: 'wireplaceSection', label: 'Wire Placement' },
    { keys: ['WIRES'], sectionId: null, label: 'Simple Wires (No solver tab)', infoOnly: true },
    { keys: ['PASSWORD', 'PASSWORDS'], sectionId: 'passwordSection', label: 'Password' },
    { keys: ['MORSE CODE', 'MORSE'], sectionId: 'morseSection', label: 'Morse Code' },
    { keys: ['DIAGRAM', 'VENN DIAGRAM', 'VENN'], sectionId: 'vennSection', label: 'Venn Diagram' },
    { keys: ['ASTROLOGY'], sectionId: 'astrologySection', label: 'Astrology' },
    { keys: ['COMPLEX WIRES', 'COMPLICATED WIRES'], sectionId: 'complexWiresSection', label: 'Complex Wires' },
    { keys: ['THE BUTTON', 'BUTTON'], sectionId: 'buttonSection', label: 'The Button' },
    { keys: ["WHO'S ON FIRST", 'WHOS ON FIRST', 'WHO IS ON FIRST'], sectionId: 'whosSection', label: "Who's on First" },
    { keys: ['SIMON SAYS', 'SIMONS'], sectionId: 'simonsSection', label: 'Simon Says' },
    { keys: ['MAZE', 'MAZES', 'MULTI MAZE', 'MULTI-MAZE'], sectionId: 'solverSection', label: 'Maze Solver' },
    { keys: ['CHESS'], sectionId: 'chessSection', label: 'Chess (8×8)' },
    { keys: ['CIRCUIT', 'CIRCUITS'], sectionId: 'circuitSection', label: 'Circuit' },
    { keys: ['SYMBOLS', 'SYMBOL', 'KEYPAD'], sectionId: 'symbolsSection', label: 'Symbols' },
    { keys: ['HANGMAN'], sectionId: 'hangmanSection', label: 'Hangman' },
    { keys: ['PIANO KEYS', 'PIANO'], sectionId: 'pianoSection', label: 'Piano Keys' },
    { keys: ["RUBIK'S CUBE", 'RUBIKS CUBE', "RUBIK'S", 'RUBIKS', 'RUBIK'], sectionId: 'rubiksSection', label: "Rubik's Cube" },
    { keys: ['BLACKJACK', 'BLACK JACK'], sectionId: 'blackjackSection', label: 'Blackjack' },
    { keys: ['BATTERIES', 'BATTERY'], sectionId: 'batteriesSection', label: 'Batteries' },
    { keys: ['LAUNDRY'], sectionId: 'laundrySection', label: 'Laundry' },
    { keys: ['BATTLESHIP', 'BATTLE SHIP'], sectionId: 'battleshipSection', label: 'Battleship' },
    { keys: ['LOGIC', 'BOOLEAN LOGIC'], sectionId: 'logicSection', label: 'Logic Solver' }
  ];

  function normalizeTitle(raw) {
    return String(raw || '')
      .toUpperCase()
      .replace(/[’'`]/g, "'")
      .replace(/[^A-Z0-9' ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function levenshtein(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    const dp = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= n; j++) {
        const tmp = dp[j];
        dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
        prev = tmp;
      }
    }
    return dp[n];
  }

  /** Match OCR card title text to a canonical Bomb module or info/needy descriptor. */
  function matchBombTitleToModule(rawText) {
    const norm = normalizeTitle(rawText);
    if (!norm || norm.length < 3) return null;

    // Normalize common OCR digit substitutions for letter-only matching
    const letterNorm = norm
      .replace(/0/g, 'O')
      .replace(/1/g, 'I')
      .replace(/5/g, 'S')
      .replace(/8/g, 'B')
      .replace(/'/g, '');

    let best = null;
    let bestScore = 0;

    for (const entry of TITLE_MAP) {
      for (const rawKey of entry.keys) {
        const key = rawKey.replace(/'/g, '');
        if (letterNorm === key) {
          return { ...entry, matchedKey: rawKey, confidence: 1 };
        }
        if (letterNorm.includes(key) && key.length >= 4) {
          const score = 0.92;
          if (score > bestScore) { bestScore = score; best = { ...entry, matchedKey: rawKey, confidence: score }; }
          continue;
        }
        const dist = levenshtein(letterNorm, key);
        const maxLen = Math.max(letterNorm.length, key.length);
        const sim = maxLen ? 1 - dist / maxLen : 0;
        if (sim >= 0.66 && sim > bestScore) {
          bestScore = sim;
          best = { ...entry, matchedKey: rawKey, confidence: Number(sim.toFixed(2)) };
        }
      }
    }
    return best;
  }

  // ── Image Pixel Helpers for Bomb Grid Segmentation ─────────────
  function isGoldTitlePixel(r, g, b) {
    return r > 155 && g > 120 && b >= 45 && b < 178 && (r - b) > 25 && (g - b) > 12;
  }

  function isRedPixel(r, g, b) {
    return r > 155 && g < 85 && b < 85 && (r - g) > 55;
  }

  function isGreenLedPixel(r, g, b) {
    return g > 155 && r < 130 && b < 165 && (g - r) > 35;
  }

  function detectRedBatteryBorder(data, w, h) {
    const bandX = Math.max(2, Math.round(w * 0.025));
    const bandY = Math.max(2, Math.round(h * 0.025));
    let total = 0, red = 0;

    // Sample top & left/right upper perimeter strips (avoids footer elements)
    const maxY = Math.round(h * 0.65);
    for (let y = 0; y < maxY; y += 2) {
      for (let x = 0; x < w; x += 4) {
        const onEdge = y < bandY || x < bandX || x >= w - bandX;
        if (!onEdge) continue;
        const idx = (y * w + x) * 4;
        total++;
        if (isRedPixel(data[idx], data[idx + 1], data[idx + 2])) red++;
      }
    }
    return total > 0 && (red / total) >= 0.2;
  }

  function clusterIntervals(flags, minGap, minSpan) {
    const spans = [];
    let start = -1, gap = 0;
    for (let i = 0; i < flags.length; i++) {
      if (flags[i]) {
        if (start < 0) start = i;
        gap = 0;
      } else if (start >= 0) {
        gap++;
        if (gap > minGap) {
          const end = i - gap;
          if (end - start + 1 >= minSpan) spans.push([start, end]);
          start = -1;
          gap = 0;
        }
      }
    }
    if (start >= 0) {
      const end = flags.length - 1 - gap;
      if (end - start + 1 >= minSpan) spans.push([start, end]);
    }
    return spans;
  }

  function estimateGridGeometry(data, w, h) {
    // 1. Determine horizontal bounds [gridX0, gridX1] from card slate interiors vs outer canvas
    const bgR = data[8], bgG = data[9], bgB = data[10]; // sample near top-left corner
    const colCardCount = new Uint32Array(w);
    const maxScanY = Math.round(h * 0.76);
    for (let y = Math.round(h * 0.04); y < maxScanY; y += 2) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const diffBg = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
        if (diffBg > 24 || (r >= 24 && r <= 75 && g >= 26 && g <= 80 && b >= 30 && b <= 95)) {
          colCardCount[x]++;
        }
      }
    }

    let gridX0 = Math.round(w * 0.02);
    let gridX1 = Math.round(w * 0.98);
    const threshCol = Math.round(maxScanY * 0.14);
    for (let x = 0; x < Math.round(w * 0.25); x++) {
      if (colCardCount[x] >= threshCol) { gridX0 = Math.max(0, x - 3); break; }
    }
    for (let x = w - 1; x >= Math.round(w * 0.75); x--) {
      if (colCardCount[x] >= threshCol) { gridX1 = Math.min(w, x + 3); break; }
    }
    const gridW = Math.max(60, gridX1 - gridX0);

    // 2. Locate Row 0 header band strictly within top 22% of image
    //    (immune to Chessboard/Circuit/Wires/Limbo yellow pixels lower inside cards)
    const topLimY = Math.min(h, Math.max(24, Math.round(h * 0.22)));
    const topFlags = new Array(topLimY).fill(false);
    const minRowGold = Math.max(6, Math.round(gridW * 0.012));
    for (let y = 0; y < topLimY; y++) {
      let rg = 0;
      for (let x = gridX0; x < gridX1; x++) {
        const idx = (y * w + x) * 4;
        if (isGoldTitlePixel(data[idx], data[idx + 1], data[idx + 2])) rg++;
      }
      topFlags[y] = rg >= minRowGold;
    }
    const topBands = clusterIntervals(topFlags, Math.max(2, Math.round(h * 0.008)), Math.max(3, Math.round(h * 0.006)));
    const row0Band = topBands[0] || [Math.round(h * 0.04), Math.round(h * 0.09)];

    // 3. Score candidate column counts (2, 3, 4) using ONLY Row 0's header band + dark vertical gutters
    const bandCenterY0 = Math.max(0, row0Band[0] - 2);
    const bandCenterY1 = Math.min(h, row0Band[1] + 2);
    const colHeaderGold = new Uint16Array(w);
    for (let y = bandCenterY0; y < bandCenterY1; y++) {
      for (let x = gridX0; x < gridX1; x++) {
        const idx = (y * w + x) * 4;
        if (isGoldTitlePixel(data[idx], data[idx + 1], data[idx + 2])) colHeaderGold[x]++;
      }
    }

    let bestCols = 3;
    let bestColScore = -Infinity;
    for (const cCand of [2, 3, 4]) {
      const cw = gridW / cCand;
      let centerGold = 0, gutterGold = 0, darkGutters = 0;
      for (let c = 0; c < cCand; c++) {
        const cx0 = Math.round(gridX0 + c * cw);
        const cx1 = Math.round(cx0 + cw);
        for (let x = cx0; x < cx1; x++) {
          const rel = (x - cx0) / cw;
          if (rel > 0.22 && rel < 0.78) centerGold += colHeaderGold[x] || 0;
          else if (rel < 0.07 || rel > 0.93) gutterGold += colHeaderGold[x] || 0;
        }
        // Check vertical dark divider gutter between adjacent columns
        if (c > 0) {
          const gx = Math.round(gridX0 + c * cw);
          let dark = 0, total = 0;
          for (let y = Math.round(h * 0.08); y < Math.min(h, Math.round(h * 0.65)); y += 4) {
            for (let dx = -2; dx <= 2; dx++) {
              const px = Math.min(w - 1, Math.max(0, gx + dx));
              const idx = (y * w + px) * 4;
              const lum = data[idx] + data[idx + 1] + data[idx + 2];
              total++;
              if (lum < 115) dark++;
            }
          }
          if (total > 0) darkGutters += (dark / total) * 200;
        }
      }
      const score = centerGold - gutterGold * 4 + darkGutters / Math.max(1, cCand - 1) + (cCand === 3 ? 40 : 0);
      if (score > bestColScore) {
        bestColScore = score;
        bestCols = cCand;
      }
    }

    // 4. Step row-by-row using square card pitch (cellW), refining each row strictly inside its top header strip
    const cellW = gridW / bestCols;
    const rows = [];
    let curY0 = Math.max(0, row0Band[0] - Math.round(cellW * 0.062));

    for (let r = 0; r < 4; r++) {
      if (curY0 + cellW * 0.65 > h) break;

      const winStart = Math.max(0, Math.round(curY0 + cellW * 0.015));
      const winEnd = Math.min(h, Math.round(curY0 + cellW * 0.22));
      const winLen = Math.max(0, winEnd - winStart);
      if (winLen < 6) break;

      const winFlags = new Array(winLen).fill(false);
      let maxRowHits = 0;
      for (let y = winStart; y < winEnd; y++) {
        let rg = 0;
        for (let c = 0; c < bestCols; c++) {
          const tx0 = Math.round(gridX0 + c * cellW + cellW * 0.14);
          const tx1 = Math.round(gridX0 + (c + 1) * cellW - cellW * 0.19);
          for (let x = tx0; x < tx1; x++) {
            const idx = (y * w + x) * 4;
            if (isGoldTitlePixel(data[idx], data[idx + 1], data[idx + 2])) rg++;
          }
        }
        if (rg > maxRowHits) maxRowHits = rg;
        winFlags[y - winStart] = rg >= minRowGold;
      }

      const bands = clusterIntervals(winFlags, Math.max(2, Math.round(cellW * 0.012)), Math.max(3, Math.round(cellW * 0.012)));
      if (r > 0 && !bands.length && maxRowHits < minRowGold) {
        break; // Reached footer or bottom below last card row
      }

      const foundBand = bands[0]
        ? [winStart + bands[0][0], winStart + bands[0][1]]
        : [Math.round(curY0 + cellW * 0.05), Math.round(curY0 + cellW * 0.13)];

      const refinedY0 = Math.max(0, foundBand[0] - Math.round(cellW * 0.062));
      rows.push({ y0: refinedY0, pitch: cellW, band: foundBand });
      curY0 = refinedY0 + Math.round(cellW * 1.015);
    }

    return { gridX0, gridX1, cols: bestCols, cellW, rows };
  }

  function renderCleanTitleCrop(srcCanvas, x0, y0, cw, ch) {
    // Upscale smooth grayscale FIRST so small serif titles remain anti-aliased for Tesseract
    const padX = 16, padY = 10;
    const scale = Math.max(3, Math.min(5, Math.round(80 / Math.max(12, ch))));
    const scaledW = Math.max(12, Math.round(cw * scale));
    const scaledH = Math.max(12, Math.round(ch * scale));
    const outW = scaledW + padX * 2;
    const outH = scaledH + padY * 2;

    const rawTmp = document.createElement('canvas');
    rawTmp.width = Math.max(1, cw);
    rawTmp.height = Math.max(1, ch);
    rawTmp.getContext('2d').drawImage(srcCanvas, x0, y0, cw, ch, 0, 0, cw, ch);

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const oCtx = out.getContext('2d', { willReadFrequently: true });
    oCtx.fillStyle = '#242934';
    oCtx.fillRect(0, 0, outW, outH);
    oCtx.imageSmoothingEnabled = true;
    oCtx.imageSmoothingQuality = 'high';
    oCtx.drawImage(rawTmp, 0, 0, cw, ch, padX, padY, scaledW, scaledH);

    const d = oCtx.getImageData(0, 0, outW, outH);
    const px = d.data;
    let goldCount = 0;

    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      if (isGoldTitlePixel(r, g, b)) goldCount++;
      const goldness = Math.max(0, (r * 0.56 + g * 0.44) - b * 0.44);
      const darkInk = Math.max(0, Math.min(255, Math.round(255 - (goldness - 42) * 2.15)));
      px[i] = darkInk;
      px[i + 1] = darkInk;
      px[i + 2] = darkInk;
      px[i + 3] = 255;
    }
    oCtx.putImageData(d, 0, 0);

    return { canvas: out, goldCount: Math.round(goldCount / (scale * scale)) };
  }

  function detectCellLedStatus(data, w, h, cx0, cy0, cw, ch) {
    const lx0 = Math.max(0, Math.round(cx0 + cw * 0.8));
    const lx1 = Math.min(w, Math.round(cx0 + cw * 0.99));
    const ly0 = Math.max(0, Math.round(cy0));
    const ly1 = Math.min(h, Math.round(cy0 + ch * 0.18));
    let red = 0, green = 0;
    for (let y = ly0; y < ly1; y++) {
      for (let x = lx0; x < lx1; x++) {
        const idx = (y * w + x) * 4;
        if (isGreenLedPixel(data[idx], data[idx + 1], data[idx + 2])) green++;
        else if (isRedPixel(data[idx], data[idx + 1], data[idx + 2])) red++;
      }
    }
    if (green > red && green >= 8) return 'solved';
    if (red >= 8) return 'unsolved';
    return 'unknown';
  }

  async function detectFooterTimer(srcCanvas, data, w, h, startY, worker) {
    if (startY >= h - 24) return null;
    let minX = w, minY = h, maxX = -1, maxY = -1, redCount = 0;
    for (let y = Math.round(startY); y < h; y++) {
      for (let x = Math.round(w * 0.45); x < w; x++) {
        const idx = (y * w + x) * 4;
        if (isRedPixel(data[idx], data[idx + 1], data[idx + 2])) {
          redCount++;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (redCount < 20 || maxX <= minX || maxY <= minY) return null;

    const cw = Math.min(w - minX, (maxX - minX) + 12);
    const ch = Math.min(h - minY, (maxY - minY) + 10);
    const x0 = Math.max(0, minX - 6);
    const y0 = Math.max(0, minY - 5);

    const crop = document.createElement('canvas');
    crop.width = cw * 3;
    crop.height = ch * 3;
    const ctx = crop.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, crop.width, crop.height);
    ctx.drawImage(srcCanvas, x0, y0, cw, ch, 0, 0, crop.width, crop.height);
    const imgData = ctx.getImageData(0, 0, crop.width, crop.height);
    const px = imgData.data;
    for (let i = 0; i < px.length; i += 4) {
      const v = isRedPixel(px[i], px[i + 1], px[i + 2]) ? 0 : 255;
      px[i] = v; px[i + 1] = v; px[i + 2] = v; px[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);

    try {
      await worker.setParameters({ tessedit_char_whitelist: '0123456789:', tessedit_pageseg_mode: '7' });
      const res = await worker.recognize(crop);
      const txt = (res?.data?.text || '').trim();
      const m = /(\d{1,2})\s*[:.]?\s*(\d{2})/.exec(txt);
      if (m) {
        const mm = Number(m[1]), ss = Number(m[2]);
        if (mm >= 0 && mm <= 99 && ss >= 0 && ss < 60) {
          return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
        }
      }
    } catch {}
    return null;
  }

  /**
   * Scan a bomb overview screenshot using BombLogic's shared Tesseract worker.
   * Returns grid metadata, red border detection, optional footer timer, and detected cards.
   */
  async function scanBombImage(img, onProgress) {
    if (!img) throw new Error('No bomb image provided');
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) throw new Error('Image has zero dimensions');

    const MAXDIM = 1100;
    const scale = Math.min(1, MAXDIM / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    if (onProgress) onProgress('Detecting bomb grid & card boundaries…');
    const hasRedBatteryBorder = detectRedBatteryBorder(data, w, h);
    const geom = estimateGridGeometry(data, w, h);

    const ensureOCR = window.BombLogic?.search?.ensureOCRWorker;
    if (typeof ensureOCR !== 'function') {
      throw new Error('Shared OCR engine is still loading — please try again in a moment.');
    }

    if (onProgress) onProgress('Loading shared Tesseract OCR engine…');
    const worker = await ensureOCR((m) => {
      if (m?.status === 'loading language traineddata' && onProgress) {
        onProgress(`Loading OCR traineddata… ${Math.round((m.progress || 0) * 100)}%`);
      }
    });

    await worker.setParameters({
      tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ' 0123456789-",
      tessedit_pageseg_mode: '7'
    });

    const cards = [];
    const totalSlots = geom.rows.length * geom.cols;
    let processed = 0;

    try {
      for (let r = 0; r < geom.rows.length; r++) {
        const rowInfo = geom.rows[r];
        const cellH = Math.max(geom.cellW * 0.85, rowInfo.pitch || geom.cellW);
        const bandTop = Math.max(0, Math.min(rowInfo.y0 + Math.round(cellH * 0.02), rowInfo.band[0] - 4));
        const bandH = Math.max(14, (rowInfo.band[1] - bandTop) + 5);

        for (let c = 0; c < geom.cols; c++) {
          processed++;
          const cx0 = Math.round(geom.gridX0 + c * geom.cellW);
          const cw = Math.round(geom.cellW);
          const tx0 = Math.max(0, Math.round(cx0 + cw * 0.13));
          const tw = Math.max(20, Math.round(cw * 0.68));

          const { canvas: titleCanvas, goldCount } = renderCleanTitleCrop(canvas, tx0, bandTop, tw, bandH);
          if (goldCount < 8) continue; // Empty card slot

          if (onProgress) onProgress(`Reading module ${processed}/${totalSlots}…`);
          let rawText = '';
          try {
            const ocrRes = await worker.recognize(titleCanvas);
            rawText = (ocrRes?.data?.text || '').trim();
          } catch {}

          const led = detectCellLedStatus(data, w, h, cx0, rowInfo.y0, cw, cellH);
          const match = matchBombTitleToModule(rawText);

          cards.push({
            row: r,
            col: c,
            rawText,
            led,
            match,
            sectionId: match?.sectionId || null,
            label: match?.label || rawText || `Slot (${r + 1},${c + 1})`,
            needy: Boolean(match?.needy),
            infoOnly: Boolean(match?.infoOnly),
            confidence: match?.confidence || 0
          });
        }
      }

      const lastRow = geom.rows[geom.rows.length - 1];
      const gridBottomY = lastRow ? (lastRow.y0 + (lastRow.pitch || geom.cellW)) : h;
      const detectedTimer = await detectFooterTimer(canvas, data, w, h, gridBottomY, worker);

      const scan = {
        rows: geom.rows.length,
        cols: geom.cols,
        hasRedBatteryBorder,
        detectedTimer,
        cards
      };
      if (typeof window !== 'undefined') {
        window.__lastBombScan = scan;
        try { window.dispatchEvent(new CustomEvent('ktane:bomb-scanned', { detail: scan })); } catch {}
      }
      return scan;
    } finally {
      // Restore default Tesseract whitelist so Search / Who's on First / Logic OCR stay clean
      try {
        await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' });
      } catch {}
    }
  }

  /**
   * Apply scanned selection into Continuous Workspace View and Top Bar Timer/Needy.
   */
  function applyScanSelectionToWorkspace(selectedSectionIds, opts = {}) {
    const ws = window.BombWorkspace;
    if (!ws) return;

    if (opts.clearFirst) {
      const prefs = window.BombState?.getPrefs();
      if (prefs) {
        document.querySelectorAll('.ws-instance-section').forEach((el) => el.remove());
        window.BombState.updatePrefs({ workspacePanels: [], collapsedPanels: {}, extraInstances: [] });
      }
    }

    ws.setMode('workspace');
    const seenCounts = new Map();
    const openedIds = [];

    (selectedSectionIds || []).forEach((secId) => {
      if (!secId) return;
      const count = (seenCounts.get(secId) || 0) + 1;
      seenCounts.set(secId, count);
      if (count === 1) {
        ws.openModule(secId, { silent: true, skipScroll: true });
        openedIds.push(secId);
      } else {
        const instId = ws.spawnModuleInstance(secId);
        if (instId) openedIds.push(instId);
      }
    });

    if (openedIds.length) {
      ws.focusSection(openedIds[0]);
      setTimeout(() => {
        document.getElementById(openedIds[0])?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }

    if (opts.timerStr) {
      setBombTimer(opts.timerStr, Boolean(opts.autoStartTimer));
    }
    if (opts.enableNeedy) {
      setNeedyReminder(true, true);
    }

    window.BombUI?.toast(`Opened ${openedIds.length} module panel${openedIds.length === 1 ? '' : 's'} in Workspace`, 'ok', 2800);
  }

  // ── Top Bar Bomb Timer & 30-Second Needy Reminder ─────────────
  const timerState = {
    defaultSec: 360, // 06:00 default
    remainingSec: 360,
    running: false,
    intervalId: null,
    needyEnabled: false,
    needySec: 30,
    needyAlerted: false
  };

  function playBeep(freq = 880, durMs = 140, count = 2) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      for (let i = 0; i < count; i++) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const t0 = ctx.currentTime + i * ((durMs + 70) / 1000);
        gain.gain.setValueAtTime(0.08, t0);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + durMs / 1000);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + durMs / 1000);
      }
      setTimeout(() => { try { ctx.close(); } catch {} }, 1000);
    } catch {}
  }

  function parseTimerString(str) {
    const m = /^(\d{1,2})\s*:\s*(\d{2})$/.exec(String(str || '').trim());
    if (m) return Number(m[1]) * 60 + Number(m[2]);
    const mins = Number(String(str || '').trim());
    if (Number.isFinite(mins) && mins > 0 && mins <= 120) return Math.round(mins * 60);
    return null;
  }

  function fmtSec(sec) {
    const s = Math.max(0, Math.floor(sec));
    const mm = Math.floor(s / 60);
    const ss = s % 60;
    return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  }

  function renderTimerUI() {
    const disp = document.getElementById('tbBombTimerDisp');
    const toggle = document.getElementById('tbBombTimerToggle');
    const needyBtn = document.getElementById('tbNeedyBtn');
    const needyOff = document.getElementById('tbNeedyOffBtn');

    if (disp) {
      disp.textContent = fmtSec(timerState.remainingSec);
      disp.classList.toggle('warn', timerState.remainingSec <= 60 && timerState.remainingSec > 20);
      disp.classList.toggle('crit', timerState.remainingSec <= 20);
    }
    if (toggle) {
      toggle.textContent = timerState.running ? '⏸' : '▶';
      toggle.title = timerState.running ? 'Pause bomb timer' : 'Start bomb timer';
      toggle.classList.toggle('running', timerState.running);
    }
    if (needyBtn) {
      if (!timerState.needyEnabled) {
        needyBtn.textContent = '🔔 Needy: Off';
        needyBtn.classList.remove('active', 'alert');
      } else if (timerState.needyAlerted) {
        needyBtn.textContent = `🔔 CHECK NEEDY (${timerState.needySec}s)`;
        needyBtn.classList.add('active', 'alert');
      } else {
        needyBtn.textContent = `🔔 Needy ${timerState.needySec}s`;
        needyBtn.classList.add('active');
        needyBtn.classList.remove('alert');
      }
    }
    if (needyOff) {
      needyOff.style.display = timerState.needyEnabled ? 'inline-flex' : 'none';
    }
  }

  function ensureTicker() {
    if (timerState.intervalId) return;
    timerState.intervalId = setInterval(() => {
      if (!timerState.running && !timerState.needyEnabled) return;

      if (timerState.running && timerState.remainingSec > 0) {
        timerState.remainingSec--;
        if (timerState.remainingSec === 0) {
          timerState.running = false;
          playBeep(440, 260, 2);
          window.BombUI?.toast('⏰ Bomb timer reached 00:00!', 'err', 4000);
        }
      }

      if (timerState.needyEnabled) {
        timerState.needySec--;
        if (timerState.needySec <= 0) {
          timerState.needySec = 30;
          timerState.needyAlerted = true;
          playBeep(960, 130, 2);
          window.BombUI?.toast('🔔 Needy Check (30s)! Check Knobs / Pressure / The Eye.', 'info', 4000);
        }
      }

      renderTimerUI();
    }, 1000);
  }

  function setBombTimer(mmss, startNow = false) {
    const secs = parseTimerString(mmss);
    if (secs === null) return false;
    timerState.defaultSec = secs;
    timerState.remainingSec = secs;
    timerState.running = Boolean(startNow);
    ensureTicker();
    renderTimerUI();
    return true;
  }

  function setNeedyReminder(enabled, resetCycle = true) {
    timerState.needyEnabled = Boolean(enabled);
    if (resetCycle) {
      timerState.needySec = 30;
      timerState.needyAlerted = false;
    }
    if (timerState.needyEnabled) ensureTicker();
    renderTimerUI();
  }

  function initTopbarTimers() {
    const disp = document.getElementById('tbBombTimerDisp');
    const toggle = document.getElementById('tbBombTimerToggle');
    const reset = document.getElementById('tbBombTimerReset');
    const needyBtn = document.getElementById('tbNeedyBtn');
    const needyOff = document.getElementById('tbNeedyOffBtn');

    if (disp) {
      disp.addEventListener('click', () => {
        const val = window.prompt('Set Bomb Timer (MM:SS, e.g. 06:00 or 08:00):', fmtSec(timerState.remainingSec));
        if (val && !setBombTimer(val, timerState.running)) {
          window.BombUI?.toast('Enter timer as MM:SS (e.g. 06:00)', 'err');
        }
      });
    }
    if (toggle) {
      toggle.addEventListener('click', () => {
        if (timerState.remainingSec <= 0) timerState.remainingSec = timerState.defaultSec;
        timerState.running = !timerState.running;
        if (timerState.running) ensureTicker();
        renderTimerUI();
      });
    }
    if (reset) {
      reset.addEventListener('click', () => {
        timerState.running = false;
        timerState.remainingSec = timerState.defaultSec;
        if (timerState.needyEnabled) {
          timerState.needySec = 30;
          timerState.needyAlerted = false;
        }
        renderTimerUI();
      });
    }
    if (needyBtn) {
      needyBtn.addEventListener('click', () => {
        if (!timerState.needyEnabled) {
          setNeedyReminder(true, true);
          window.BombUI?.toast('30s Needy reminder armed', 'ok', 1800);
        } else {
          // Clicking while active resets the 30s countdown & clears alert ("Checked!")
          timerState.needySec = 30;
          timerState.needyAlerted = false;
          renderTimerUI();
          window.BombUI?.toast('Needy timer reset to 30s', 'info', 1400);
        }
      });
    }
    if (needyOff) {
      needyOff.addEventListener('click', (e) => {
        e.stopPropagation();
        setNeedyReminder(false, true);
      });
    }
    renderTimerUI();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initTopbarTimers);
    else initTopbarTimers();
  }

  /**
   * Fast (~4ms) heuristic check whether an image looks like a multi-module
   * full bomb overview card (>= 2 horizontal gold-title bands and >= 3 populated cells).
   */
  function looksLikeBombOverview(img) {
    try {
      const iw = img?.naturalWidth || img?.width || 0;
      const ih = img?.naturalHeight || img?.height || 0;
      if (!iw || !ih) return false;
      const maxDim = 420;
      const scale = Math.min(1, maxDim / Math.max(iw, ih));
      const w = Math.max(1, Math.round(iw * scale));
      const h = Math.max(1, Math.round(ih * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      const { data } = ctx.getImageData(0, 0, w, h);
      const geom = estimateGridGeometry(data, w, h);
      if (geom.rows.length < 2 || geom.cols < 2) return false;

      let goldCells = 0;
      for (let r = 0; r < geom.rows.length; r++) {
        const rowInfo = geom.rows[r];
        const bandTop = Math.max(0, rowInfo.band[0] - 2);
        const bandBot = Math.min(h, rowInfo.band[1] + 2);
        for (let col = 0; col < geom.cols; col++) {
          const cx0 = Math.round(geom.gridX0 + col * geom.cellW + geom.cellW * 0.1);
          const cx1 = Math.round(geom.gridX0 + (col + 1) * geom.cellW - geom.cellW * 0.1);
          let hits = 0;
          for (let y = bandTop; y < bandBot; y++) {
            for (let x = cx0; x < cx1; x += 2) {
              const idx = (y * w + x) * 4;
              if (isGoldTitlePixel(data[idx], data[idx + 1], data[idx + 2])) hits++;
            }
          }
          if (hits >= 5) goldCells++;
        }
      }
      return goldCells >= 3;
    } catch {
      return false;
    }
  }

  /**
   * One-step bomb drop handler: scans the full bomb screenshot and opens
   * all detected unsolved modules (including duplicates) directly into Workspace.
   */
  async function quickAutoOpenBomb(img) {
    if (!img) return;
    window.BombUI?.toast('🔍 Scanning bomb screenshot…', 'info', 2500);
    try {
      const scan = await scanBombImage(img);
      try { window.dispatchEvent(new CustomEvent('ktane:bomb-scanned', { detail: scan })); } catch {}

      const chosen = scan.cards
        .filter((c) => c.led !== 'solved' && c.sectionId)
        .map((c) => c.sectionId);
      if (scan.hasRedBatteryBorder && !chosen.includes('batteriesSection')) {
        chosen.push('batteriesSection');
      }

      if (!chosen.length) {
        window.BombWorkspace?.openBombScanModal?.();
        window.BombUI?.toast('Review scanned modules in the Bomb Scanner modal', 'info', 2800);
        return scan;
      }

      const hasNeedy = scan.cards.some((c) => c.needy);
      applyScanSelectionToWorkspace(chosen, {
        clearFirst: true,
        timerStr: scan.detectedTimer || undefined,
        autoStartTimer: Boolean(scan.detectedTimer),
        enableNeedy: hasNeedy
      });

      const unknownCount = scan.cards.filter((c) => !c.match).length;
      if (unknownCount > 0 && window.BombWorkspace?.openBombScanModal) {
        window.BombWorkspace.openBombScanModal();
        window.BombUI?.toast(`Opened ${chosen.length} modules — ${unknownCount} title(s) need quick check`, 'info', 3400);
      }
      return scan;
    } catch (err) {
      window.BombUI?.toast(err.message || 'Could not auto-scan bomb screenshot', 'err', 3500);
      window.BombWorkspace?.openBombScanModal?.();
      return null;
    }
  }

  window.BombScanner = {
    TITLE_MAP,
    normalizeTitle,
    matchBombTitleToModule,
    detectRedBatteryBorder,
    estimateGridGeometry,
    looksLikeBombOverview,
    scanBombImage,
    quickAutoOpenBomb,
    applyScanSelectionToWorkspace,
    setBombTimer,
    setNeedyReminder,
    parseTimerString,
    fmtSec,
    getTimerState: () => ({ ...timerState })
  };
})();
