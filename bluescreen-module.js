/**
 * Bluescreen (Needy) Solver Module for Bomb 2.0
 *
 * Crash rule (same every game):
 *   1. Start with the sum of the 4 error digits.
 *   2. Armed modules even -> + first digit, otherwise - last digit.
 *   3. Serial has a vowel -> + 4.
 *   4. Serial's last digit is odd -> - 2.
 *   5. More disarmed than armed -> + third digit.
 *   6. Count that many disarmed modules in reading order (skipping armed, wrapping after last;
 *      totals <= 0 add the disarmed count until > 0). Needy modules and Timer do not count.
 */
(function () {
  'use strict';

  const NEEDY_MODULES = new Set([
    'Bluescreen',
    'Breaker',
    'Timer'
  ]);

  const SAMPLE_MESSAGE =
    'The screen crashed with error 8136.\n' +
    'At the crash: 1 disarmed and 7 armed modules (needy modules and the Timer do not count).\n' +
    'Open the module the Helpers name and press Power Cycle a minute ago, or the bomb detonates.';

  const STORAGE_KEY = 'ktane_bluescreen_state_v1';

  const cleanSerial = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const serialHasVowel = (s) => /[AEIOU]/.test(cleanSerial(s));
  const serialLastDigit = (s) => {
    const m = cleanSerial(s).match(/\d/g);
    return m ? Number(m[m.length - 1]) : null;
  };
  const numOrNull = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
  }

  function parseCrashMessage(text) {
    const t = String(text || '').replace(/[*_`]/g, '');
    const out = { error: null, disarmed: null, armed: null, serial: null };
    const err = t.match(/error(?:\s*(?:number|code|no\.?|#))?\s*[:#]?\s*(\d{4})\b/i) || t.match(/(?:^|[^\d])(\d{4})(?!\d)/);
    if (err) out.error = err[1];
    const dis = t.match(/(\d+)\s+disarmed/i) || t.match(/disarmed(?:\s+modules?)?\s*[:=]\s*(\d+)/i);
    if (dis) out.disarmed = Number(dis[1]);
    const arm = t.match(/(\d+)\s+armed/i) || t.match(/(?:^|[^a-z])armed(?:\s+modules?)?\s*[:=]\s*(\d+)/i);
    if (arm) out.armed = Number(arm[1]);
    const ser = t.match(/serial(?:\s*number)?\s*[:=]?\s*([A-Z0-9]{4,})/i);
    if (ser) out.serial = cleanSerial(ser[1]);
    return out;
  }

  function solveBluescreen({ error, armed, disarmed, serial }) {
    const digits = /^\d{4}$/.test(String(error || '')) ? String(error).split('').map(Number) : null;
    const A = Number.isInteger(numOrNull(armed)) && numOrNull(armed) >= 0 ? numOrNull(armed) : null;
    const D = Number.isInteger(numOrNull(disarmed)) && numOrNull(disarmed) >= 0 ? numOrNull(disarmed) : null;
    const ser = cleanSerial(serial);
    const lastSer = ser ? serialLastDigit(ser) : null;

    const missing = [];
    if (!digits) missing.push('error number');
    if (D === null) missing.push('disarmed count');
    if (A === null) missing.push('armed count');
    if (!ser) missing.push('serial');

    const steps = [];
    let total = digits ? digits.reduce((a, b) => a + b, 0) : null;
    steps.push({
      text: digits ? `Sum of digits (${digits.join(' + ')})` : 'Sum of the four digits',
      delta: total,
      applies: digits ? true : null,
      start: true
    });

    const add = (text, applies, delta) => {
      steps.push({ text, delta, applies });
      if (applies && total !== null && delta !== null) total += delta;
    };

    let known = !!digits;
    if (A === null) {
      known = false;
      steps.push({ text: 'Armed even → + first digit, else − last digit', delta: null, applies: null });
    } else if (A % 2 === 0) {
      add(`${A} armed (even) → + first digit`, true, digits ? digits[0] : null);
    } else {
      add(`${A} armed (odd) → − last digit`, true, digits ? -digits[3] : null);
    }

    if (!ser) {
      known = false;
      steps.push({ text: 'Serial has a vowel → + 4', delta: 4, applies: null });
    } else {
      const hv = serialHasVowel(ser);
      add(`Serial ${ser} ${hv ? 'has a vowel' : 'has no vowel'} → + 4`, hv, 4);
    }

    if (!ser) {
      known = false;
      steps.push({ text: "Serial's last digit odd → − 2", delta: -2, applies: null });
    } else if (lastSer === null) {
      add(`Serial ${ser} has no digit → − 2`, false, -2);
    } else {
      add(`Serial's last digit ${lastSer} is ${lastSer % 2 ? 'odd' : 'even'} → − 2`, lastSer % 2 === 1, -2);
    }

    if (A === null || D === null) {
      known = false;
      steps.push({ text: 'More disarmed than armed → + third digit', delta: null, applies: null });
    } else {
      add(`${D} disarmed ${D > A ? '>' : '≤'} ${A} armed → + third digit`, D > A, digits ? digits[2] : null);
    }

    if (!known) total = null;
    let count = total;
    let wraps = 0;
    if (count !== null && D > 0 && count <= 0) {
      wraps = Math.ceil((1 - count) / D);
      count += wraps * D;
    }

    let position = null;
    if (D === 1) position = 1;
    else if (count !== null && D > 0) position = ((count - 1) % D) + 1;

    return {
      steps,
      total,
      count,
      wraps,
      position,
      missing,
      disarmed: D,
      armed: A,
      noneDisarmed: D === 0,
      onlyOne: D === 1,
      ok: position !== null
    };
  }

  function countableModules(names) {
    const list = (names || [])
      .map((name, i) => ({ name: String(name || '').trim(), slot: i + 1 }))
      .filter((m) => m.name && !NEEDY_MODULES.has(m.name));
    const seen = {};
    const copies = {};
    list.forEach((m) => { copies[m.name] = (copies[m.name] || 0) + 1; });
    return list.map((m) => {
      seen[m.name] = (seen[m.name] || 0) + 1;
      return { ...m, copy: seen[m.name], copies: copies[m.name] };
    });
  }

  function moduleLabel(m) {
    return m.copies > 1 ? `${m.name} #${m.copy}` : m.name;
  }

  // ── Bluescreen Screenshot Vision ───────────────────────────────
  const isBluePixel = (r, g, b) => b > 140 && (b - r) > 90 && (b - g) > 50;

  function locateErrorNumber({ data, width: W, height: H }) {
    const px = (x, y) => {
      const i = (y * W + x) * 4;
      return [data[i], data[i + 1], data[i + 2]];
    };
    const rows = new Int32Array(H);
    const cols = new Int32Array(W);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const [r, g, b] = px(x, y);
        if (isBluePixel(r, g, b)) {
          rows[y]++;
          cols[x]++;
        }
      }
    }
    const maxR = Math.max(...rows);
    const maxC = Math.max(...cols);
    if (maxR < W * 0.2 || maxC < H * 0.2) {
      return { reason: 'No blue screen detected in this picture — make sure Bluescreen is crashed.' };
    }
    const span = (arr, max) => {
      let a = 0;
      let b = arr.length - 1;
      while (a < b && arr[a] < max * 0.3) a++;
      while (b > a && arr[b] < max * 0.3) b--;
      return [a, b];
    };
    const [x0, x1] = span(cols, maxC);
    const [y0, y1] = span(rows, maxR);
    const pw = x1 - x0 + 1;
    const ph = y1 - y0 + 1;

    const mask = new Uint8Array(pw * ph);
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        const [r, g, b] = px(x0 + x, y0 + y);
        if (Math.min(r, g, b) > 175) mask[y * pw + x] = 1;
      }
    }

    const seen = new Uint8Array(pw * ph);
    const stack = new Int32Array(pw * ph);
    const parts = [];
    for (let s = 0; s < pw * ph; s++) {
      if (!mask[s] || seen[s]) continue;
      let n = 0;
      let top = 0;
      let bx0 = pw;
      let by0 = ph;
      let bx1 = -1;
      let by1 = -1;
      stack[top++] = s;
      seen[s] = 1;
      while (top) {
        const p = stack[--top];
        const x = p % pw;
        const y = (p - x) / pw;
        n++;
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= pw || ny >= ph) continue;
            const q = ny * pw + nx;
            if (mask[q] && !seen[q]) {
              seen[q] = 1;
              stack[top++] = q;
            }
          }
        }
      }
      parts.push({ x0: bx0, y0: by0, x1: bx1, y1: by1, n, w: bx1 - bx0 + 1, h: by1 - by0 + 1 });
    }

    const digits = parts.filter(
      (p) => p.h >= ph * 0.08 && p.h <= ph * 0.3 && (p.y0 + p.y1) / 2 > ph * 0.5 && p.w <= p.h * 1.1 && p.n / (p.w * p.h) < 0.8
    );
    if (!digits.length) {
      return { reason: 'Found the blue screen, but could not locate the 4-digit error number.' };
    }

    let best = null;
    for (const d of digits) {
      const row = digits.filter(
        (o) => Math.min(o.y1, d.y1) - Math.max(o.y0, d.y0) >= Math.min(o.h, d.h) * 0.6 && Math.abs(o.h - d.h) <= d.h * 0.25
      );
      if (!best || row.length > best.length) best = row;
    }
    best.sort((a, b) => a.x0 - b.x0);
    const glyphs = best.map((p) => [x0 + p.x0, y0 + p.y0, x0 + p.x1, y0 + p.y1]);
    const box = [
      Math.min(...glyphs.map((g) => g[0])),
      Math.min(...glyphs.map((g) => g[1])),
      Math.max(...glyphs.map((g) => g[2])),
      Math.max(...glyphs.map((g) => g[3]))
    ];
    return { panel: [x0, y0, x1, y1], glyphs, box };
  }

  function makeInkCanvas(src, [bx0, by0, bx1, by1], targetH = 64) {
    const pad = Math.round((by1 - by0 + 1) * 0.3);
    const sx = Math.max(0, bx0 - pad);
    const sy = Math.max(0, by0 - pad);
    const sw = Math.min(src.width - sx, bx1 - bx0 + 1 + pad * 2);
    const sh = Math.min(src.height - sy, by1 - by0 + 1 + pad * 2);
    const k = targetH / Math.max(1, by1 - by0 + 1);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(sw * k));
    c.height = Math.max(1, Math.round(sh * k));
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(src.canvas, sx, sy, sw, sh, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = Math.min(d.data[i], d.data[i + 1], d.data[i + 2]);
      const ink = v > 175 ? 0 : 255;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = ink;
      d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
    return c;
  }

  async function readBluescreenImage(img, onStatus = () => {}) {
    const W = img.naturalWidth || img.width;
    const H = img.naturalHeight || img.height;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, W, H);
    const loc = locateErrorNumber(g.getImageData(0, 0, W, H));
    if (!loc.glyphs) return { ok: false, reason: loc.reason };

    onStatus('Reading the 4-digit error number…');
    const S = window.BombLogic && window.BombLogic.search;
    if (!S || typeof S.ensureOCRWorker !== 'function') {
      return { ok: false, reason: 'OCR engine is unavailable — enter the 4-digit error number manually.' };
    }
    const worker = await S.ensureOCRWorker();
    const src = { canvas: cv, width: W, height: H };
    await worker.setParameters({ tessedit_char_whitelist: '0123456789', tessedit_pageseg_mode: '7' });
    const lineRes = await worker.recognize(makeInkCanvas(src, loc.box));
    const line = String(lineRes?.data?.text || '').replace(/\D/g, '');
    const four = (s) => /^\d{4}$/.test(s);

    let each = '';
    if (!four(line)) {
      await worker.setParameters({ tessedit_char_whitelist: '0123456789', tessedit_pageseg_mode: '10' });
      for (const box of loc.glyphs) {
        const res = await worker.recognize(makeInkCanvas(src, box));
        each += (String(res?.data?.text || '').replace(/\D/g, '') || '?')[0];
      }
    }
    const error = four(line) ? line : four(each) ? each : (line || each);
    return {
      ok: four(error),
      error,
      sure: four(line) && loc.glyphs.length === 4,
      line,
      each,
      reason: four(error) ? '' : `Read "${error}" — type the 4-digit error number below.`
    };
  }

  window.BluescreenSolver = {
    NEEDY_MODULES,
    SAMPLE_MESSAGE,
    parseCrashMessage,
    solveBluescreen,
    countableModules,
    moduleLabel,
    ordinal,
    locateErrorNumber
  };

  if (typeof document === 'undefined' || !window.ModuleKit) return;

  const K = window.ModuleKit;
  const { $, esc } = K;

  function loadPersisted() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  const saved = loadPersisted() || {};
  const state = {
    message: saved.message || '',
    error: saved.error || '',
    disarmed: saved.disarmed || '',
    armed: saved.armed || '',
    ticked: Array.isArray(saved.ticked) ? saved.ticked : [],
    boardNames: Array.isArray(saved.boardNames) ? saved.boardNames : [],
    thumb: '',
    status: { text: '', ok: null },
    busy: false
  };
  window.bluescreenModuleState = state;

  function persistState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        message: state.message,
        error: state.error,
        disarmed: state.disarmed,
        armed: state.armed,
        ticked: state.ticked,
        boardNames: state.boardNames
      }));
    } catch {}
  }

  function boardNamesFromScan(scan) {
    if (!scan || !Array.isArray(scan.cards)) return [];
    return scan.cards.map((c) => {
      if (c?.match?.label) return c.match.label.replace(/\s*\([^)]*\)$/, '');
      if (c?.rawTitle) return c.rawTitle;
      return '';
    });
  }

  function injectStyles() {
    K.injectBase();
    if ($('bluescreenStyles')) return;
    const style = document.createElement('style');
    style.id = 'bluescreenStyles';
    style.textContent = `
      .bsod-facts { display: grid; grid-template-columns: 1.6fr repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
      .bsod-facts label { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
      .bsod-facts input { width: 100%; box-sizing: border-box; font-family: var(--font-mono, monospace); font-weight: 700; }
      @media (max-width: 640px) {
        .bsod-facts { grid-template-columns: repeat(3, minmax(0, 1fr)); }
        .bsod-facts .bsod-serial-wrap { grid-column: 1 / -1; }
      }
      .bsod-cards { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
      .bsod-card { cursor: pointer; background: var(--bg-surface, #0e1119); color: var(--text-dim, #9aa6be); border: 1px solid var(--border-strong, #323a4f); border-radius: 8px; padding: 5px 10px; font-size: 12px; font-weight: 700; transition: all .15s; }
      .bsod-card:hover { border-color: var(--accent, #f5c542); color: var(--text-strong, #fff); }
      .bsod-card.on { background: var(--accent-dim, rgba(245,197,66,0.14)); border-color: var(--accent, #f5c542); color: var(--accent-bright, #ffd875); }
      .bsod-card.hit { border-color: var(--green, #3ddc84); background: var(--green-dim, rgba(61,220,132,0.16)); color: var(--green, #3ddc84); box-shadow: 0 0 0 1px var(--green, #3ddc84) inset; }
      .bsod-rules { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
      .bsod-rule { display: grid; grid-template-columns: 26px 1fr auto 32px; gap: 8px; align-items: center; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--border, #232938); background: var(--bg-surface, #0e1119); font-size: 12.5px; }
      .bsod-rule.hit { border-color: var(--green-border, rgba(61,220,132,0.45)); background: var(--green-dim, rgba(61,220,132,0.08)); }
      .bsod-rule.no { opacity: 0.62; }
      .bsod-rule-n { font-family: var(--font-mono, monospace); font-weight: 800; color: var(--accent-bright, #ffd875); text-align: center; }
      .bsod-rule-txt { font-family: var(--font-mono, monospace); font-size: 12px; color: var(--text, #e6ebf4); min-width: 0; word-break: break-word; }
      .bsod-rule-delta { font-family: var(--font-mono, monospace); font-weight: 800; color: var(--accent-bright, #ffd875); }
      .bsod-rule-badge { text-align: right; font-weight: 800; font-size: 12px; }
      .bsod-rule.hit .bsod-rule-badge { color: var(--green, #3ddc84); }
      .bsod-note { margin-top: 10px; padding: 9px 12px; border: 1px solid var(--border, #232938); border-radius: 10px; font-family: var(--font-mono, monospace); font-size: 12px; color: var(--text-dim, #9aa6be); line-height: 1.55; }
      .bsod-note b { color: var(--text-strong, #fff); }
      .bsod-copy-list { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
    `;
    document.head.appendChild(style);
  }

  function renderUI() {
    const section = $('bluescreenSection');
    if (!section) return;

    if (!state.boardNames.length && window.__lastBombScan) {
      state.boardNames = boardNamesFromScan(window.__lastBombScan);
    }

    section.innerHTML = `
      <div class="mk-shell">
        <div class="mk-head">
          <div class="mk-title"><span>🟦</span> Bluescreen Solver <span class="mk-pill">Needy · 60s Power Cycle</span></div>
          <div class="mk-actions">
            <button class="mk-btn" type="button" data-act="clear">Clear</button>
            <button class="mk-btn" type="button" data-act="next" title="Keep ticked board cards, clear error & counts">↻ Next Crash</button>
            <button class="mk-btn gold" type="button" data-act="sample">⚡ Sample</button>
          </div>
        </div>
        <div class="mk-layout">
          <div>
            <div class="mk-card">
              <div class="mk-card-title">Crash Screenshot & Message</div>
              <input type="file" id="bluescreenFileInput" accept="image/*" style="display:none;">
              <div id="bluescreenDropzone" class="mk-dropzone">
                <div class="mk-drop-icon">:( 8136</div>
                <div class="mk-drop-title">Click, drop or <kbd>Ctrl+V</kbd> the Bluescreen screenshot</div>
                <div class="mk-drop-sub">Reads the <b>4-digit error number</b> — paste the bot's crash message below for counts</div>
              </div>
              <div id="bluescreenThumb" style="margin-bottom:8px;"></div>
              <div id="bluescreenStatus"></div>

              <label class="mk-label" for="bluescreenMsg">Crash message (paste as-is):</label>
              <textarea id="bluescreenMsg" class="mk-textarea" style="min-height:74px;" spellcheck="false" placeholder="The screen crashed with error 8136.&#10;At the crash: 1 disarmed and 7 armed modules (needy modules and the Timer do not count).">${esc(state.message)}</textarea>

              <div class="bsod-facts">
                <label class="bsod-serial-wrap">
                  <span class="mk-label">Serial (all bombs)</span>
                  <input type="text" class="mk-input" id="bluescreenSerialInput" placeholder="E1ZQGHV1" spellcheck="false" autocomplete="off">
                </label>
                <label>
                  <span class="mk-label">Error #</span>
                  <input type="text" inputmode="numeric" maxlength="4" class="mk-input" id="bluescreenError" placeholder="8136" value="${esc(state.error)}">
                </label>
                <label>
                  <span class="mk-label">Disarmed</span>
                  <input type="text" inputmode="numeric" maxlength="3" class="mk-input" id="bluescreenDisarmed" placeholder="—" value="${esc(state.disarmed)}">
                </label>
                <label>
                  <span class="mk-label">Armed</span>
                  <input type="text" inputmode="numeric" maxlength="3" class="mk-input" id="bluescreenArmed" placeholder="—" value="${esc(state.armed)}">
                </label>
              </div>

              <div id="bluescreenBoardWrap" style="margin-top:12px;"></div>
            </div>
          </div>

          <div>
            <div class="mk-banner">
              <div class="mk-banner-row">
                <div>
                  <div class="mk-banner-lbl">Power Cycle</div>
                  <div id="bluescreenAnswer" class="mk-answer"></div>
                  <div id="bluescreenStats" class="mk-stats"></div>
                </div>
                <button id="bluescreenCopyBtn" class="mk-btn gold" type="button" data-act="copy">📋 Copy</button>
              </div>
            </div>
            <div id="bluescreenCopyList" class="bsod-copy-list"></div>
            <details class="mk-details" open>
              <summary>Working — every true rule, top to bottom, then count disarmed modules</summary>
              <div id="bluescreenWorking"></div>
            </details>
          </div>
        </div>
      </div>
    `;

    $('bluescreenSerialInput').value = K.savedSerial();
    K.wirePictures({
      sectionId: 'bluescreenSection',
      dropzoneId: 'bluescreenDropzone',
      inputId: 'bluescreenFileInput',
      onPictures: handlePictures
    });

    $('bluescreenMsg').addEventListener('input', (e) => takeMessage(e.target.value));
    $('bluescreenSerialInput').addEventListener('input', () => update());
    $('bluescreenError').addEventListener('input', (e) => {
      state.error = e.target.value.replace(/\D/g, '').slice(0, 4);
      e.target.value = state.error;
      persistState();
      update();
    });
    $('bluescreenDisarmed').addEventListener('input', (e) => {
      state.disarmed = e.target.value.replace(/\D/g, '').slice(0, 3);
      e.target.value = state.disarmed;
      persistState();
      update();
    });
    $('bluescreenArmed').addEventListener('input', (e) => {
      state.armed = e.target.value.replace(/\D/g, '').slice(0, 3);
      e.target.value = state.armed;
      persistState();
      update();
    });

    section.addEventListener('click', onClick);
    update();
  }

  function syncSerialValue(ser) {
    const clean = cleanSerial(ser);
    if (!clean) return;
    const bsEl = $('bluescreenSerialInput');
    if (bsEl && bsEl.value !== clean) {
      bsEl.value = clean;
      bsEl.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const barEl = $('serialBarInput');
    if (barEl && barEl.value !== clean) {
      barEl.value = clean;
      barEl.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function takeMessage(text) {
    state.message = text;
    const parsed = parseCrashMessage(text);
    if (parsed.error !== null) {
      state.error = parsed.error;
      const el = $('bluescreenError');
      if (el) el.value = state.error;
    }
    if (parsed.disarmed !== null) {
      state.disarmed = String(parsed.disarmed);
      const el = $('bluescreenDisarmed');
      if (el) el.value = state.disarmed;
    }
    if (parsed.armed !== null) {
      state.armed = String(parsed.armed);
      const el = $('bluescreenArmed');
      if (el) el.value = state.armed;
    }
    if (parsed.serial) syncSerialValue(parsed.serial);
    persistState();
    update();
  }

  async function handlePictures(items) {
    const item = items && items[0];
    if (!item || !item.img) return;
    state.thumb = item.uri || '';
    if (state.busy) return;
    state.busy = true;
    state.status = { text: 'Looking for the error number…', ok: null };
    update();
    try {
      const res = await readBluescreenImage(item.img, (msg) => {
        state.status = { text: msg, ok: null };
        updateStatusOnly();
      });
      if (res.error) {
        state.error = res.error.slice(0, 4);
        const errEl = $('bluescreenError');
        if (errEl) errEl.value = state.error;
      }
      if (res.ok) {
        const extra = (state.disarmed === '' || state.armed === '') ? ' Now paste the crash message or enter disarmed/armed counts.' : '';
        state.status = { text: `✓ Error ${res.error}${res.sure ? '' : ' — verify digits against screenshot'}.${extra}`, ok: res.sure };
      } else {
        state.status = { text: `⚠ ${res.reason}`, ok: false };
      }
    } catch (err) {
      state.status = { text: `⚠ ${err.message} — enter the 4-digit error number manually.`, ok: false };
    } finally {
      state.busy = false;
      persistState();
      update();
    }
  }

  function updateStatusOnly() {
    const st = $('bluescreenStatus');
    if (!st) return;
    if (!state.status.text) { st.innerHTML = ''; return; }
    st.innerHTML = `<div class="mk-status ${state.status.ok === false ? 'bad' : state.status.ok ? 'ok' : ''}">${esc(state.status.text)}</div>`;
  }

  function update() {
    updateStatusOnly();
    const thumbEl = $('bluescreenThumb');
    if (thumbEl) {
      thumbEl.innerHTML = state.thumb
        ? `<div class="mk-chip"><img src="${state.thumb}" alt="bluescreen" class="mk-thumb"><span>${state.error ? `Error ${esc(state.error)}` : 'Bluescreen image'}</span><button type="button" class="mk-x" data-act="clear-thumb" aria-label="Clear image">✕</button></div>`
        : '';
    }

    const cards = countableModules(state.boardNames);
    const tickedSet = new Set(state.ticked);
    const tickedCards = cards.filter((c) => tickedSet.has(c.slot));

    const typedD = state.disarmed === '' ? null : Number(state.disarmed);
    const typedA = state.armed === '' ? null : Number(state.armed);
    const tickD = tickedCards.length || null;
    const tickA = tickD !== null && cards.length ? cards.length - tickD : null;
    const D = typedD !== null ? typedD : tickD;
    const A = typedA !== null ? typedA : tickA;
    const serialVal = ($('bluescreenSerialInput')?.value || K.savedSerial() || '').trim();

    const r = solveBluescreen({ error: state.error, armed: A, disarmed: D, serial: serialVal });
    const named = r.ok && tickedCards.length === r.disarmed ? tickedCards[r.position - 1] : null;
    const tickMismatch = cards.length > 0 && tickedCards.length > 0 && r.disarmed !== null && tickedCards.length !== r.disarmed;
    const where = r.ok ? (r.onlyOne ? 'the only disarmed module' : `the ${ordinal(r.position)} disarmed module`) : '';
    const answer = !r.ok ? '' : named ? moduleLabel(named) : r.onlyOne ? 'Only disarmed module' : `${ordinal(r.position)} disarmed`;

    // Update Disarmed/Armed placeholders when ticked cards give defaults
    const disEl = $('bluescreenDisarmed');
    if (disEl) disEl.placeholder = tickD !== null ? String(tickD) : '—';
    const armEl = $('bluescreenArmed');
    if (armEl) armEl.placeholder = tickA !== null ? String(tickA) : '—';

    // Board cards picker (when scanned bomb exists)
    const boardWrap = $('bluescreenBoardWrap');
    if (boardWrap) {
      if (cards.length > 0) {
        boardWrap.innerHTML = `
          <div class="mk-row" style="justify-content:space-between; margin-bottom:4px;">
            <span class="mk-label" style="margin:0;">Disarmed at crash — tap them (board order)</span>
            <span class="mk-dim">${tickedCards.length} ticked${tickMismatch ? ` · ⚠ counts say ${r.disarmed}` : ''}</span>
          </div>
          <div class="bsod-cards">
            ${cards.map((c) => {
              const on = tickedSet.has(c.slot);
              const hit = named && named.slot === c.slot;
              return `<button type="button" class="bsod-card ${on ? 'on' : ''} ${hit ? 'hit' : ''}" data-act="toggle-card" data-slot="${c.slot}">${on ? '✓ ' : ''}${esc(moduleLabel(c))}</button>`;
            }).join('')}
          </div>`;
      } else {
        boardWrap.innerHTML = `<div class="mk-dim">Tip: Drop or scan a full bomb screenshot first to tap disarmed modules by name here.</div>`;
      }
    }

    // Answer banner
    const ansEl = $('bluescreenAnswer');
    const statsEl = $('bluescreenStats');
    const copyBtn = $('bluescreenCopyBtn');
    if (ansEl) {
      if (answer) {
        ansEl.innerHTML = `🔌 ${esc(named ? moduleLabel(named) : where.replace(/^the /, '').toUpperCase())}`;
      } else if (state.busy) {
        ansEl.innerHTML = `<span class="ph">📷 READING…</span>`;
      } else if (r.noneDisarmed) {
        ansEl.innerHTML = `<span class="ph">NO DISARMED MODULE? CHECK COUNTS</span>`;
      } else if (r.missing.length) {
        ansEl.innerHTML = `<span class="ph">NEED: ${esc(r.missing.join(', ').toUpperCase())}</span>`;
      } else {
        ansEl.innerHTML = `<span class="ph">— — —</span>`;
      }
    }
    if (statsEl) {
      statsEl.textContent = r.ok
        ? `${r.count !== null ? `COUNT ${r.count} · ` : ''}${r.disarmed} DISARMED${named ? ` · CARD ${named.slot}` : ''}`
        : `${r.disarmed ?? '?'} DISARMED · ${r.armed ?? '?'} ARMED`;
    }
    if (copyBtn) copyBtn.dataset.copy = answer;

    // Copy items
    const copyList = $('bluescreenCopyList');
    if (copyList) {
      if (answer) {
        const items = [{ label: `📋 Copy (${answer})`, value: answer }];
        if (named) items.push({ label: `Power cycle ${moduleLabel(named)}`, value: `Power cycle ${moduleLabel(named)}` });
        items.push({ label: `Power cycle ${where}`, value: `Power cycle ${where} (left to right, top to bottom, skip armed)` });
        copyList.innerHTML = items.map((it) => `<button type="button" class="mk-btn small gold" data-act="copy-val" data-val="${esc(it.value)}">${esc(it.label)}</button>`).join('');
      } else {
        copyList.innerHTML = '';
      }
    }

    // Working breakdown
    const workEl = $('bluescreenWorking');
    if (workEl) {
      let running = 0;
      const listHtml = r.steps.map((s, i) => {
        if (s.applies && s.delta !== null) running += s.delta;
        const sign = s.delta === null ? '' : (s.delta >= 0 && !s.start ? `+${s.delta}` : String(s.delta));
        const cls = s.applies === true ? 'hit' : s.applies === false ? 'no' : 'block';
        const badge = s.applies === true ? (r.total !== null ? running : '✓') : s.applies === false ? '✗' : '?';
        return `<li class="bsod-rule ${cls}">
          <span class="bsod-rule-n">${s.start ? '=' : i}</span>
          <span class="bsod-rule-txt">${esc(s.text)}</span>
          <span class="bsod-rule-delta">${s.applies === false ? '—' : esc(sign)}</span>
          <span class="bsod-rule-badge">${esc(String(badge))}</span>
        </li>`;
      }).join('');

      let noteHtml = '';
      if (r.onlyOne) {
        noteHtml = 'Only one disarmed module: whatever the total, the count lands on it.';
      } else if (r.total === null) {
        noteHtml = 'The total needs every fact above.';
      } else {
        noteHtml = `Total <b>${r.total}</b>` +
          (r.wraps ? ` ≤ 0 → + ${r.disarmed} × ${r.wraps} = <b>${r.count}</b>` : '') +
          (r.ok ? ` → count ${r.count} disarmed module${r.count === 1 ? '' : 's'}, wrapping after the ${ordinal(r.disarmed)} → <b>${esc(where)}</b>` : '');
      }
      if (named) noteHtml += ` = <b>${esc(moduleLabel(named))}</b> (card ${named.slot} on the board).`;
      else if (!cards.length && r.ok && !r.onlyOne) {
        noteHtml += ' Count disarmed modules left → right, top → bottom, skipping armed ones.';
      }

      workEl.innerHTML = `<ol class="bsod-rules">${listHtml}</ol><div class="bsod-note">${noteHtml}</div>`;
    }
  }

  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'sample') {
      const msgEl = $('bluescreenMsg');
      if (msgEl) msgEl.value = SAMPLE_MESSAGE;
      state.status = { text: '', ok: null };
      takeMessage(SAMPLE_MESSAGE);
    } else if (act === 'next') {
      state.message = '';
      state.error = '';
      state.disarmed = '';
      state.armed = '';
      state.thumb = '';
      state.status = { text: '', ok: null };
      if ($('bluescreenMsg')) $('bluescreenMsg').value = '';
      if ($('bluescreenError')) $('bluescreenError').value = '';
      if ($('bluescreenDisarmed')) $('bluescreenDisarmed').value = '';
      if ($('bluescreenArmed')) $('bluescreenArmed').value = '';
      persistState();
      update();
    } else if (act === 'clear') {
      state.message = '';
      state.error = '';
      state.disarmed = '';
      state.armed = '';
      state.ticked = [];
      state.thumb = '';
      state.status = { text: '', ok: null };
      if ($('bluescreenMsg')) $('bluescreenMsg').value = '';
      if ($('bluescreenError')) $('bluescreenError').value = '';
      if ($('bluescreenDisarmed')) $('bluescreenDisarmed').value = '';
      if ($('bluescreenArmed')) $('bluescreenArmed').value = '';
      persistState();
      update();
    } else if (act === 'clear-thumb') {
      state.thumb = '';
      update();
    } else if (act === 'toggle-card') {
      const slot = Number(btn.dataset.slot);
      if (!slot) return;
      const set = new Set(state.ticked);
      if (set.has(slot)) set.delete(slot);
      else set.add(slot);
      state.ticked = [...set].sort((a, b) => a - b);
      persistState();
      update();
    } else if (act === 'copy') {
      const val = btn.dataset.copy || '';
      if (val) K.copyText(val, btn, '📋 Copy');
    } else if (act === 'copy-val') {
      const val = btn.dataset.val || '';
      if (val) K.copyText(val, btn);
    }
  }

  window.addEventListener('ktane:bomb-scanned', (e) => {
    const names = boardNamesFromScan(e.detail);
    if (names.length) {
      state.boardNames = names;
      state.ticked = [];
      persistState();
      if ($('bluescreenBoardWrap')) update();
    }
  });

  window.initBluescreenModule = function () {
    injectStyles();
    renderUI();
    try { window.BombLogic?.search?.preWarmOCR?.(); } catch {}
  };
})();
