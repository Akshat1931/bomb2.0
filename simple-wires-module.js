/**
 * Simple Wires (3-6 Colored Wires) Solver Module for Bomb 2.0
 * Ported from Mann-Upadhyay-12/Bomb (wiresSolver.js + wiresVision.js + index.jsx)
 * Note: Distinct from Wire Sequences (wires-module.js / wiresSection).
 */
(function () {
  'use strict';

  const SIMPLE_WIRES_KEY = 'bombvision_wires_manual';
  const WIRE_COLORS = ['red', 'white', 'blue', 'yellow', 'black'];
  const WIRE_SWATCH = { red: '#e0393b', white: '#f2f2f2', blue: '#2f7fe0', yellow: '#f2c230', black: '#1b1b1f' };
  const SAMPLE_MANUAL =
    '3 wires:\n' +
    'If there are no yellow wires, cut the second wire.\n' +
    'Otherwise, if the last wire is white, cut the last wire.\n' +
    'Otherwise, if there is more than one blue wire, cut the last blue wire.\n' +
    'Otherwise, cut the last wire.\n\n' +
    '4 wires:\n' +
    'If there is more than one red wire and the last digit of the serial number is odd, cut the last red wire.\n' +
    'Otherwise, if the last wire is yellow and there are no red wires, cut the first wire.\n' +
    'Otherwise, if there is exactly one blue wire, cut the first wire.\n' +
    'Otherwise, if there is more than one yellow wire, cut the last wire.\n' +
    'Otherwise, cut the second wire.\n\n' +
    '5 wires:\n' +
    'If the last wire is black and the last digit of the serial number is odd, cut the fourth wire.\n' +
    'Otherwise, if there is exactly one red wire and there is more than one yellow wire, cut the first wire.\n' +
    'Otherwise, if there are no black wires, cut the second wire.\n' +
    'Otherwise, cut the first wire.\n\n' +
    '6 wires:\n' +
    'If there are no yellow wires and the last digit of the serial number is odd, cut the third wire.\n' +
    'Otherwise, if there is exactly one yellow wire and there is more than one white wire, cut the fourth wire.\n' +
    'Otherwise, if there are no red wires, cut the last wire.\n' +
    'Otherwise, cut the fourth wire.';

  const NUM_WORDS = { zero: 0, no: 0, none: 0, one: 1, a: 1, an: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
  const ORD = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5, sixth: 6, '6th': 6 };
  const COL = '(red|white|blue|yellow|black)';
  const toNum = (w) => (/^\d+$/.test(w) ? Number(w) : NUM_WORDS[w]);
  const ordOf = (w) => (w === 'last' ? 'last' : ORD[w] || (/^\d+$/.test(w) ? Number(w) : null));
  const ordWord = (n) => (n === 'last' ? 'last' : ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'][n] || `${n}th`);
  const ordinal = (n) => ['', '1st', '2nd', '3rd', '4th', '5th', '6th'][n] || `${n}th`;

  function compileWireClause(raw) {
    const t = raw.trim().toLowerCase().replace(/[“”"'*]/g, '').replace(/\.$/, '').replace(/^(?:if|when)\s+/, '').replace(/^the\s+/, '');
    if (!t) return null;
    if (/^(?:otherwise|else|in all other cases|any other case|none of the above)/.test(t)) return { desc: 'otherwise', eval: () => true };

    const count = (c, col) => c.wires.filter((w) => w === col).length;
    const n = '(no|none|zero|one|a|an|single|two|three|four|five|six|\\d+)';
    let m;

    if ((m = t.match(new RegExp(`^(?:there\\s+(?:are|is)\\s+)?(exactly\\s+|only\\s+)?${n}\\s+${COL}\\s+wires?(?:\\s+(?:present|on\\s+the\\s+module))?$`)))) {
      const k = toNum(m[2]), col = m[3];
      return { desc: k === 0 ? `no ${col} wires` : `exactly ${k} ${col}`, eval: (c) => count(c, col) === k };
    }
    if ((m = t.match(new RegExp(`^(?:there\\s+(?:are|is)\\s+)?(more\\s+than|at\\s+least|at\\s+most|fewer\\s+than|less\\s+than|over|under)\\s+${n}\\s+${COL}\\s+wires?$`)))) {
      const k = toNum(m[2]), col = m[3], op = m[1].replace(/\s+/g, ' ');
      const test = {
        'more than': (a) => a > k, over: (a) => a > k, 'at least': (a) => a >= k,
        'at most': (a) => a <= k, 'fewer than': (a) => a < k, 'less than': (a) => a < k, under: (a) => a < k
      }[op];
      return { desc: `${op} ${k} ${col}`, eval: (c) => test(count(c, col)) };
    }
    if ((m = t.match(new RegExp(`^(?:number|count)\\s+of\\s+${COL}\\s+wires\\s+is\\s+(odd|even)$`)))) {
      const col = m[1], odd = m[2] === 'odd';
      return { desc: `${col} count ${m[2]}`, eval: (c) => (count(c, col) % 2 === 1) === odd };
    }
    if ((m = t.match(new RegExp(`^(?:there\\s+are\\s+)?(more|fewer|less)\\s+${COL}\\s+wires\\s+than\\s+${COL}(?:\\s+wires)?$`)))) {
      const a = m[2], b = m[3], more = m[1] === 'more';
      return { desc: `${more ? 'more' : 'fewer'} ${a} than ${b}`, eval: (c) => (more ? count(c, a) > count(c, b) : count(c, a) < count(c, b)) };
    }
    if ((m = t.match(new RegExp(`^(first|second|third|fourth|fifth|sixth|last|\\d)(?:st|nd|rd|th)?\\s+wire\\s+is\\s+(not\\s+)?(?:a\\s+)?${COL}((?:\\s*(?:,|or)\\s*${COL})*)(?:\\s+wire)?$`)))) {
      const pos = ordOf(m[1]), neg = Boolean(m[2]), cols = [m[3], ...(m[4].match(/red|white|blue|yellow|black/g) || [])];
      return {
        desc: `${ordWord(pos)} wire ${neg ? '≠' : '='} ${cols.join(' / ')}`,
        eval: (c) => {
          const w = c.wires[pos === 'last' ? c.wires.length - 1 : pos - 1];
          return w ? cols.includes(w) !== neg : false;
        }
      };
    }

    const compileBtnClause = window.BombLogic?.button?.compileClause;
    if (typeof compileBtnClause === 'function') {
      const sc = compileBtnClause(t);
      if (sc && sc.kind === 'serial') return { desc: sc.desc, serial: true, eval: (c) => sc.eval({ serial: c.serial }) };
    }
    return { desc: raw.trim(), unknown: true, eval: () => null };
  }

  function compileCut(raw) {
    const t = raw.trim().toLowerCase().replace(/[“”"'*]/g, '').replace(/\.$/, '');
    let m;
    if ((m = t.match(new RegExp(`(?:cut|snip)\\s+(?:the\\s+)?(first|second|third|fourth|fifth|sixth|last|\\d)(?:st|nd|rd|th)?\\s+${COL}\\s+wire`)))) {
      const which = ordOf(m[1]), col = m[2];
      return {
        desc: `${ordWord(which)} ${col} wire`,
        pick: (ws) => {
          const idx = ws.map((w, i) => (w === col ? i : -1)).filter((i) => i >= 0);
          return idx.length ? (which === 'last' ? idx[idx.length - 1] : (idx[which - 1] ?? -1)) : -1;
        }
      };
    }
    if ((m = t.match(/(?:cut|snip)\s+(?:the\s+)?(first|second|third|fourth|fifth|sixth|last|\d)(?:st|nd|rd|th)?\s+wire/)) ||
        (m = t.match(/(?:cut|snip)\s+wire\s+(?:number\s+|#)?(\d)/))) {
      const which = ordOf(m[1]);
      return {
        desc: `${ordWord(which)} wire`,
        pick: (ws) => (which === 'last' ? ws.length - 1 : which - 1 < ws.length ? which - 1 : -1)
      };
    }
    return null;
  }

  function parseWiresManual(text) {
    const sections = {};
    const unclear = [];
    let cur = null;
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      let line = raw.replace(/[*_`#>]/g, '').replace(/^\s*(?:[-•–]|\d+[.)])\s+/, '').trim();
      if (!line) continue;
      const head = line.match(/^(?:for\s+|if\s+there\s+are\s+|section\s*:?\s*)?(3|4|5|6|three|four|five|six)[\s-]*wires?\b(?:\s+(?:module|section|rules))?\s*[:.\-–—]?\s*(.*)$/i);
      if (head) {
        cur = toNum(head[1].toLowerCase());
        sections[cur] = sections[cur] || [];
        line = head[2].trim();
        if (!line) continue;
      }
      if (!cur) continue;
      const body = line.replace(/^otherwise\s*[,:]?\s*(?=if\b|when\b)/i, '');
      let cond = null, cut = null, m;
      if ((m = body.match(/^(?:if|when)\s+(.+?)\s*(?:,|:|→|->|=>|\s-\s|\bthen\b)\s*(?:then\s+)?((?:cut|snip)\b.+)$/i))) { cond = m[1]; cut = m[2]; }
      else if ((m = body.match(/^((?:cut|snip)\b.+?)\s+(?:if|when)\s+(.+)$/i))) { cut = m[1]; cond = m[2]; }
      else if ((m = body.match(/^(?:otherwise|else|in all other cases)\s*[,:]?\s*((?:cut|snip)\b.+)$/i))) { cond = 'otherwise'; cut = m[1]; }
      else if ((m = body.match(/^(.+?)\s*(?::|→|->|=>)\s*((?:cut|snip)\b.+)$/i))) { cond = m[1]; cut = m[2]; }
      else { unclear.push(raw.trim()); continue; }

      const clauses = cond.split(/\s*,?\s+and\s+|\s*;\s*/i).map(compileWireClause).filter(Boolean);
      const c = compileCut(cut);
      const rule = { n: sections[cur].length + 1, text: line, clauses, cut: c };
      sections[cur].push(rule);
      if (!c || clauses.some((x) => x.unknown)) unclear.push(raw.trim());
    }
    return { sections, unclear };
  }

  function solveWires(parsed, wires, serial) {
    const list = (parsed && parsed.sections && parsed.sections[wires.length]) || [];
    const ctx = { wires, serial };
    const rows = [];
    let match = null, blocked = null;
    for (const rule of list) {
      const vals = rule.clauses.map((c) => c.eval(ctx));
      const result = vals.some((v) => v === false) ? false : vals.every((v) => v === true) ? true : null;
      rows.push({ rule, vals, result });
      if (match || blocked) continue;
      if (result === true) match = rule;
      else if (result === null) blocked = rule;
    }
    const cut = match && match.cut ? match.cut.pick(wires) : -1;
    return { rows, match, blocked, cut, section: list.length ? wires.length : null };
  }

  // ── Simple Wires Pixel Color Vision ──────────────────────────
  const dist = (r, g, b, R, G, B) => Math.hypot(r - R, g - G, b - B);

  function classifyWirePixel(r, g, b) {
    if (r > 140 && r - g > 70 && r - b > 70) return 'red';
    if (r > 160 && g > 130 && b < 130 && r - b > 70) return 'yellow';
    if (b > 140 && b - r > 60 && b - g > 15) return 'blue';
    if (Math.min(r, g, b) > 185) return 'white';
    if (Math.max(r, g, b) < 75 && Math.max(r, g, b) - Math.min(r, g, b) <= 8) return 'black';
    return null;
  }

  function readWiresPixels({ data, width: W, height: H }) {
    const px = (x, y) => { const i = (y * W + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
    const hist = new Map();
    for (let y = Math.round(H * 0.4); y < H * 0.7; y += 3) {
      for (let x = Math.round(W * 0.1); x < W * 0.9; x += 3) {
        const [r, g, b] = px(x, y);
        const k = `${r >> 2},${g >> 2},${b >> 2}`;
        hist.set(k, (hist.get(k) || 0) + 1);
      }
    }
    const [bgKey] = [...hist.entries()].sort((a, b) => b[1] - a[1])[0] || ['8,8,10'];
    const [BR, BG, BB] = bgKey.split(',').map((v) => Number(v) * 4 + 2);

    const yA = Math.round(H * 0.15), yB = Math.round(H * 0.4);
    const ink = new Int32Array(W);
    for (let x = Math.round(W * 0.06); x < W * 0.94; x++) {
      for (let y = yA; y < yB; y++) {
        const [r, g, b] = px(x, y);
        if (dist(r, g, b, BR, BG, BB) > 25) ink[x]++;
      }
    }
    const runs = [];
    let cur = null;
    for (let x = 0; x < W; x++) {
      if (ink[x] >= 3) { if (!cur) cur = { x0: x, x1: x }; cur.x1 = x; }
      else if (cur) { runs.push(cur); cur = null; }
    }
    if (cur) runs.push(cur);
    const caps = runs.filter((r) => r.x1 - r.x0 + 1 >= W * 0.03 && r.x1 - r.x0 + 1 <= W * 0.12);
    if (caps.length < 3 || caps.length > 6) {
      return { reason: `Found ${caps.length} wire${caps.length === 1 ? '' : 's'} — tap the wire colors below.` };
    }

    const wires = [], votes = [];
    for (const c of caps) {
      const xc = (c.x0 + c.x1) / 2, half = (c.x1 - c.x0 + 1) * 0.6;
      const tally = {};
      let n = 0;
      for (let y = Math.round(H * 0.4); y < H * 0.72; y += 2) {
        let best = null, bd = 0;
        for (let x = Math.max(0, Math.round(xc - half)); x <= Math.min(W - 1, Math.round(xc + half)); x++) {
          const [r, g, b] = px(x, y);
          const d = dist(r, g, b, BR, BG, BB);
          if (d > bd) { bd = d; best = [r, g, b]; }
        }
        if (!best || bd < 10) continue;
        const k = classifyWirePixel(...best);
        if (k) { tally[k] = (tally[k] || 0) + 1; n++; }
      }
      const [top, cnt] = Object.entries(tally).sort((a, b) => b[1] - a[1])[0] || [null, 0];
      wires.push(top);
      votes.push(n ? cnt / n : 0);
    }
    return {
      wires,
      places: caps.map((c) => Math.round((c.x0 + c.x1) / 2)),
      sure: wires.every(Boolean) && votes.every((v) => v >= 0.6),
      votes
    };
  }

  function readWiresImage(img) {
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, W, H);
    return readWiresPixels(g.getImageData(0, 0, W, H));
  }

  window.SimpleWiresSolver = { WIRE_COLORS, SAMPLE_MANUAL, parseWiresManual, solveWires, readWiresPixels };

  if (typeof document === 'undefined' || !window.ModuleKit) return;

  const K = window.ModuleKit;
  const { $, esc } = K;

  function loadManual() { try { return localStorage.getItem(SIMPLE_WIRES_KEY) || ''; } catch { return ''; } }
  function saveManual(v) { try { localStorage.setItem(SIMPLE_WIRES_KEY, v); } catch {} }

  const state = { manual: loadManual(), wires: [], thumb: '', status: { text: '', ok: null } };

  function injectStyles() {
    K.injectBase();
    if ($('simpleWiresStyles')) return;
    const style = document.createElement('style');
    style.id = 'simpleWiresStyles';
    style.textContent = `
      .sw-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
      .sw-wire { display: grid; grid-template-rows: auto 66px auto auto; justify-items: center; gap: 5px; padding: 7px 6px 5px; border-radius: 10px; border: 1px solid var(--border-strong, #323a4f); background: var(--bg-surface, #0e1119); min-width: 68px; }
      .sw-wire.cut { border-color: var(--green, #3ddc84); box-shadow: 0 0 0 1px var(--green, #3ddc84) inset; background: var(--green-dim, rgba(61,220,132,0.14)); }
      .sw-n { font-family: var(--font-mono, monospace); font-weight: 800; font-size: 12px; color: var(--accent-bright, #ffd875); }
      .sw-line { width: 9px; height: 100%; border-radius: 5px; background: var(--wc); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.25), 0 0 0 1px rgba(0,0,0,0.45); }
      .sw-swatches { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 6px; }
      .sw-swatch { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 8px; border: 1px solid var(--border-strong, #323a4f); background: var(--bg-surface, #0e1119); color: var(--text, #e6ebf4); font-size: 12px; font-weight: 700; cursor: pointer; text-transform: capitalize; }
      .sw-swatch::before { content: ''; width: 10px; height: 10px; border-radius: 50%; background: var(--sw); border: 1px solid rgba(255,255,255,0.3); }
      .sw-swatch:hover { border-color: var(--accent, #f5c542); }
      .sw-rules { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
      .sw-rule { display: grid; grid-template-columns: 24px 1fr auto 28px; gap: 8px; align-items: center; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--border, #232938); background: var(--bg-surface, #0e1119); font-size: 12px; }
      .sw-rule.hit { border-color: var(--green, #3ddc84); background: var(--green-dim, rgba(61,220,132,0.1)); }
      .sw-rule.no { opacity: 0.58; }
      .sw-rule.block { border-color: var(--accent, #f5c542); }
      .sw-clause { display: inline-block; margin: 2px 4px 2px 0; padding: 1px 6px; border-radius: 5px; background: var(--bg-card, #151924); border: 1px solid var(--border, #232938); }
      .sw-clause.t { border-color: var(--green-border); color: var(--green); }
      .sw-clause.f { text-decoration: line-through; opacity: 0.6; }
      .sw-clause.q { border-color: var(--accent-border); color: var(--accent-bright); }
    `;
    document.head.appendChild(style);
  }

  function renderUI() {
    const section = $('simpleWiresSection');
    if (!section) return;
    section.innerHTML = `
      <div class="mk-shell">
        <div class="mk-head">
          <div class="mk-title"><span>🧵</span> Simple Wires Solver <span class="mk-pill">3–6 Wires · Vision</span></div>
          <div class="mk-actions">
            <button class="mk-btn" type="button" data-act="clear">Clear</button>
            <button class="mk-btn gold" type="button" data-act="sample">⚡ Sample</button>
          </div>
        </div>
        <div class="mk-layout">
          <div>
            <div class="mk-card">
              <div class="mk-card-title">Wires Screenshot &amp; Manual</div>
              <input type="file" id="simpleWiresFileInput" accept="image/*" style="display:none;">
              <div id="simpleWiresDropzone" class="mk-dropzone">
                <div class="mk-drop-icon">〰 〰 〰</div>
                <div class="mk-drop-title">Click, drop or <kbd>Ctrl+V</kbd> the Wires picture</div>
                <div class="mk-drop-sub">Detects wire colors left → right automatically, or tap below</div>
              </div>
              <div id="simpleWiresThumb" style="margin-bottom:8px;"></div>
              <div id="simpleWiresStatus"></div>
              <div class="mk-row" style="justify-content:space-between; margin-bottom:4px;">
                <label class="mk-label" for="simpleWiresManualInput" style="margin:0;">Helper Manual (3, 4, 5 &amp; 6 wires):</label>
                <span id="simpleWiresCounts" class="mk-dim"></span>
              </div>
              <textarea id="simpleWiresManualInput" class="mk-textarea" style="min-height:110px;" spellcheck="false" placeholder="3 wires:&#10;If there are no yellow wires, cut the second wire.&#10;Otherwise, cut the last wire.">${esc(state.manual)}</textarea>
              <div class="mk-row">
                <span class="mk-label">Serial (all bombs)</span>
                <input id="simpleWiresSerialInput" type="text" class="mk-input" style="flex:1; min-width:120px; text-transform:uppercase; font-family:var(--font-mono);" placeholder="E1ZQGHV1" spellcheck="false" autocomplete="off">
              </div>
              <div style="margin-top:8px;">
                <span class="mk-label">Wires Left → Right (<span id="simpleWiresLen">0</span>):</span>
                <div id="simpleWiresRow" class="sw-row"></div>
                <div id="simpleWiresAddRow" class="sw-swatches">
                  <span class="mk-label" style="min-width:auto;">Add:</span>
                  ${WIRE_COLORS.map((c) => `<button type="button" class="sw-swatch" style="--sw:${WIRE_SWATCH[c]};" data-act="add-wire" data-col="${c}">${c}</button>`).join('')}
                </div>
              </div>
            </div>
          </div>
          <div>
            <div class="mk-banner">
              <div class="mk-banner-row">
                <div>
                  <div class="mk-banner-lbl">Cut Wire</div>
                  <div id="simpleWiresAnswer" class="mk-answer"></div>
                  <div id="simpleWiresStats" class="mk-stats"></div>
                </div>
                <button id="simpleWiresCopyBtn" class="mk-btn gold" type="button" data-act="copy">📋 Copy</button>
              </div>
            </div>
            <div id="simpleWiresCopyList" style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:14px;"></div>
            <details class="mk-details" open>
              <summary id="simpleWiresWorkTitle">Rules — first match wins</summary>
              <div id="simpleWiresWorking"></div>
            </details>
          </div>
        </div>
      </div>
    `;
    $('simpleWiresSerialInput').value = K.savedSerial();
    K.wirePictures({
      sectionId: 'simpleWiresSection',
      dropzoneId: 'simpleWiresDropzone',
      inputId: 'simpleWiresFileInput',
      onPictures: handlePictures
    });
    $('simpleWiresManualInput').addEventListener('input', (e) => {
      state.manual = e.target.value;
      saveManual(state.manual);
      update();
    });
    $('simpleWiresSerialInput').addEventListener('input', () => update());
    section.addEventListener('change', (e) => {
      if (e.target.dataset?.act === 'wire-col') {
        const idx = Number(e.target.dataset.i);
        state.wires = state.wires.map((w, j) => (j === idx ? e.target.value : w));
        update();
      }
    });
    section.addEventListener('click', onClick);
    update();
  }

  function handlePictures(items) {
    const item = items && items[0];
    if (!item || !item.img) return;
    state.thumb = item.uri || '';
    const res = readWiresImage(item.img);
    if (!res.wires) {
      state.status = { text: `⚠ ${res.reason}`, ok: false };
    } else {
      state.wires = res.wires.map((w) => w || 'black');
      state.status = res.sure
        ? { text: `✓ ${res.wires.length} wires: ${res.wires.join(', ')}`, ok: true }
        : { text: `⚠ ${res.wires.length} wires: ${res.wires.map((w) => w || '?').join(', ')} — verify colors below.`, ok: false };
    }
    update();
  }

  function update() {
    const st = $('simpleWiresStatus');
    if (st) st.innerHTML = state.status.text ? `<div class="mk-status ${state.status.ok === false ? 'bad' : state.status.ok ? 'ok' : ''}">${esc(state.status.text)}</div>` : '';
    const th = $('simpleWiresThumb');
    if (th) th.innerHTML = state.thumb ? `<div class="mk-chip"><img src="${state.thumb}" alt="wires" class="mk-thumb"><span>${state.wires.length ? `${state.wires.length} wires` : 'Wires image'}</span><button type="button" class="mk-x" data-act="clear-thumb">✕</button></div>` : '';

    const parsed = parseWiresManual(state.manual);
    const counts = [3, 4, 5, 6].filter((n) => parsed.sections[n] && parsed.sections[n].length);
    const cntEl = $('simpleWiresCounts');
    if (cntEl) cntEl.textContent = (counts.length ? counts.map((n) => `${n}w ×${parsed.sections[n].length}`).join(' · ') : 'no rules') + (parsed.unclear.length ? ` · ⚠ ${parsed.unclear.length} unclear` : '');

    const serialVal = ($('simpleWiresSerialInput')?.value || K.savedSerial() || '').trim();
    const r = solveWires(parsed, state.wires, serialVal);
    const cutIdx = r.cut;
    const answer = cutIdx >= 0 ? `Cut wire ${cutIdx + 1} (${state.wires[cutIdx]})` : '';

    if ($('simpleWiresLen')) $('simpleWiresLen').textContent = String(state.wires.length);
    if ($('simpleWiresAddRow')) $('simpleWiresAddRow').style.display = state.wires.length < 6 ? 'flex' : 'none';

    const rowEl = $('simpleWiresRow');
    if (rowEl) {
      rowEl.innerHTML = state.wires.map((w, i) => `
        <div class="sw-wire ${i === cutIdx ? 'cut' : ''}">
          <span class="sw-n">${i + 1}</span>
          <span class="sw-line" style="--wc:${WIRE_SWATCH[w] || '#888'};"></span>
          <select class="mk-select" style="font-size:11px; padding:2px 4px;" data-act="wire-col" data-i="${i}">
            ${WIRE_COLORS.map((c) => `<option value="${c}"${c === w ? ' selected' : ''}>${c}</option>`).join('')}
          </select>
          <button type="button" class="mk-x" data-act="del-wire" data-i="${i}" title="Remove wire">✕</button>
        </div>
      `).join('');
    }

    const blockedBy = r.blocked ? r.blocked.clauses.filter((_, i) => r.rows.find((x) => x.rule === r.blocked)?.vals[i] === null) : [];
    const placeholder = !state.manual.trim() ? 'PASTE THE WIRES MANUAL'
      : !state.wires.length ? 'PASTE WIRES PICTURE OR ADD BELOW'
      : state.wires.length < 3 ? 'ADD AT LEAST 3 WIRES'
      : !r.section ? `NO ${state.wires.length}-WIRE SECTION IN MANUAL`
      : r.blocked ? (blockedBy.some((c) => c.serial) ? 'NEED: SERIAL NUMBER' : `RULE ${r.blocked.n} UNCLEAR`)
      : r.match && !r.match.cut ? `RULE ${r.match.n}: CUT NOT UNDERSTOOD`
      : r.match ? 'THAT WIRE IS NOT PRESENT — CHECK COLORS'
      : 'NO RULE MATCHED';

    if ($('simpleWiresAnswer')) {
      $('simpleWiresAnswer').innerHTML = answer
        ? `✂ ${esc(ordinal(cutIdx + 1).toUpperCase())} WIRE (${esc(state.wires[cutIdx].toUpperCase())})`
        : `<span class="ph">${esc(placeholder)}</span>`;
    }
    if ($('simpleWiresStats')) $('simpleWiresStats').textContent = r.match ? `${state.wires.length} WIRES · RULE ${r.match.n}` : `${state.wires.length} WIRES`;
    if ($('simpleWiresCopyBtn')) $('simpleWiresCopyBtn').dataset.copy = answer;

    if ($('simpleWiresCopyList')) {
      $('simpleWiresCopyList').innerHTML = answer
        ? [
            `<button type="button" class="mk-btn small gold" data-act="copy-val" data-val="${esc(answer)}">📋 Copy (${esc(answer)})</button>`,
            `<button type="button" class="mk-btn small" data-act="copy-val" data-val="${cutIdx + 1}">Wire # (${cutIdx + 1})</button>`
          ].join('')
        : '';
    }

    if ($('simpleWiresWorkTitle')) $('simpleWiresWorkTitle').textContent = r.section ? `${state.wires.length}-Wire Rules — first match wins` : 'Rules — first match wins';
    if ($('simpleWiresWorking')) {
      if (!r.section) {
        $('simpleWiresWorking').innerHTML = '<div class="mk-dim">Paste the manual and add 3–6 wires to evaluate rules.</div>';
      } else {
        $('simpleWiresWorking').innerHTML = `
          <ol class="sw-rules">
            ${r.rows.map(({ rule, vals, result }) => {
              const cls = rule === r.match ? 'hit' : rule === r.blocked ? 'block' : (result === false || r.match ? 'no' : '');
              const badge = rule === r.match ? '✓' : result === false ? '✗' : '?';
              return `<li class="sw-rule ${cls}">
                <span style="font-family:var(--font-mono); font-weight:800; color:var(--accent-bright); text-align:center;">${rule.n}</span>
                <span>${rule.clauses.map((c, idx) => `<span class="sw-clause ${c.unknown ? 'q' : vals[idx] === true ? 't' : vals[idx] === false ? 'f' : 'q'}">${esc(c.desc)}</span>`).join('')}</span>
                <span style="font-family:var(--font-mono); font-weight:700;">${esc(rule.cut ? rule.cut.desc : '?')}</span>
                <span style="text-align:right; font-weight:800; color:${rule === r.match ? 'var(--green)' : 'var(--text-dim)'};">${badge}</span>
              </li>`;
            }).join('')}
          </ol>
          ${parsed.unclear.length ? `<div class="mk-warn" style="margin-top:8px;">Unclear lines: ${parsed.unclear.map((l) => esc(l)).join(' · ')}</div>` : ''}
        `;
      }
    }
  }

  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'clear') {
      state.wires = []; state.thumb = ''; state.status = { text: '', ok: null }; update();
    } else if (act === 'sample') {
      state.manual = SAMPLE_MANUAL;
      state.wires = ['yellow', 'black', 'blue', 'red', 'black', 'white'];
      state.status = { text: '', ok: null };
      saveManual(state.manual);
      if ($('simpleWiresManualInput')) $('simpleWiresManualInput').value = state.manual;
      update();
    } else if (act === 'clear-thumb') {
      state.thumb = ''; update();
    } else if (act === 'add-wire') {
      if (state.wires.length < 6) { state.wires = [...state.wires, btn.dataset.col]; update(); }
    } else if (act === 'del-wire') {
      const idx = Number(btn.dataset.i);
      state.wires = state.wires.filter((_, j) => j !== idx);
      update();
    } else if (act === 'copy') {
      const val = btn.dataset.copy || '';
      if (val) K.copyText(val, btn, '📋 Copy');
    } else if (act === 'copy-val') {
      const val = btn.dataset.val || '';
      if (val) K.copyText(val, btn);
    }
  }

  window.addEventListener('ktane:manuals-synced', (e) => {
    const m = e.detail?.state?.manuals;
    if (m && typeof m.simple_wires_manual === 'string' && m.simple_wires_manual !== state.manual) {
      state.manual = m.simple_wires_manual;
      if ($('simpleWiresManualInput')) $('simpleWiresManualInput').value = state.manual;
      update();
    }
  });

  window.initSimpleWiresModule = function () {
    injectStyles();
    renderUI();
  };
})();
