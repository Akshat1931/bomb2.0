/**
 * Echo Solver Module for Bomb 2.0
 * Ported from Mann-Upadhyay-12/Bomb (echoSolver.js + echoVision.js + index.jsx)
 *
 * Directed pair lookup ("shown word -> word to enter") across 10 stages,
 * with OCR/typo edit-distance tolerance and screenshot reading.
 */
(function () {
  'use strict';

  const ECHO_KEY = 'bombvision_echo_pairs';
  const SAMPLE_PAIRS = 'COYLY → CHACE\nHABIT → PLONK\nCONGA → BRISK\nPLONK → TAWNY\nFJORD → MIRTH';
  const WORD = "[A-Za-z][A-Za-z'-]*";

  function parseEchoPairs(text) {
    const pairs = [];
    const seen = new Map();
    const dupes = [];
    const add = (a, b) => {
      const from = a.toUpperCase(), to = b.toUpperCase();
      if (seen.has(from) && seen.get(from) !== to) dupes.push(from);
      if (!seen.has(from)) { seen.set(from, to); pairs.push({ from, to }); }
    };
    const sep = new RegExp(`(${WORD})\\s*(?:→|⟶|->|=>|—>|>|—|–|-|:|=|\\bto\\b|\\|)\\s*(${WORD})`, 'g');
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      const line = raw.replace(/[*_`#]/g, '').replace(/^\s*(?:[-•]\s+|\d+[.)]\s*)/, '').trim();
      if (!line) continue;
      let found = false;
      for (const part of line.split(/\s*[,;]\s*|\s{3,}|\t+(?=\S+\s*(?:→|->|:|=))/)) {
        sep.lastIndex = 0;
        let m;
        while ((m = sep.exec(part))) { add(m[1], m[2]); found = true; }
      }
      if (!found) {
        const words = line.split(/[\s\t]+/).filter((w) => new RegExp(`^${WORD}$`).test(w));
        if (words.length === 2) add(words[0], words[1]);
      }
    }
    return { pairs, map: seen, dupes };
  }

  function editDistance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return d[a.length][b.length];
  }

  function lookupEcho(parsed, word) {
    const w = String(word || '').toUpperCase().replace(/[^A-Z'-]/g, '');
    if (!w || !parsed || !parsed.pairs.length) return null;
    if (parsed.map.has(w)) return { from: w, to: parsed.map.get(w), exact: true };
    const scored = parsed.pairs.map((p) => ({ p, d: editDistance(w, p.from) })).sort((a, b) => a.d - b.d);
    const best = scored[0], next = scored[1];
    const limit = w.length >= 7 ? 2 : 1;
    if (best.d <= limit && (!next || next.d > best.d)) return { from: best.p.from, to: best.p.to, exact: false, distance: best.d };
    const right = parsed.pairs.find((p) => p.to === w);
    return { near: scored.filter((s) => s.d <= limit + 1).slice(0, 3).map((s) => s.p.from), onRight: right ? right.from : null };
  }

  // ── Echo Screenshot Vision ───────────────────────────────────
  function connectedPieces(mask, W, H) {
    const seen = new Uint8Array(W * H), stack = new Int32Array(W * H), out = [];
    for (let s = 0; s < W * H; s++) {
      if (!mask[s] || seen[s]) continue;
      let top = 0, n = 0, x0 = W, y0 = H, x1 = -1, y1 = -1;
      stack[top++] = s; seen[s] = 1;
      while (top) {
        const p = stack[--top], x = p % W, y = (p - x) / W; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const q = ny * W + nx;
          if (mask[q] && !seen[q]) { seen[q] = 1; stack[top++] = q; }
        }
      }
      out.push({ x0, y0, x1, y1, n, w: x1 - x0 + 1, h: y1 - y0 + 1 });
    }
    return out;
  }

  function locateEchoWord({ data, width: W, height: H }) {
    const mask = new Uint8Array(W * H);
    for (let y = Math.round(H * 0.25); y < H * 0.85; y++) {
      for (let x = Math.round(W * 0.05); x < W * 0.95; x++) {
        const i = (y * W + x) * 4;
        if (Math.min(data[i], data[i + 1], data[i + 2]) > 170) mask[y * W + x] = 1;
      }
    }
    const ps = connectedPieces(mask, W, H).filter((p) => p.h >= H * 0.03 && p.n >= 12);
    if (!ps.length) return { reason: 'No word found — is this the Echo module? Type the word below.' };
    const tall = ps.sort((a, b) => b.h - a.h)[0];
    const line = ps.filter((p) => Math.min(p.y1, tall.y1) - Math.max(p.y0, tall.y0) >= Math.min(p.h, tall.h) * 0.5);
    if (line.length < 2) return { reason: 'No word found — is this the Echo module? Type the word below.' };
    return {
      box: [Math.min(...line.map((p) => p.x0)), Math.min(...line.map((p) => p.y0)), Math.max(...line.map((p) => p.x1)), Math.max(...line.map((p) => p.y1))],
      letters: line.length
    };
  }

  async function readEchoImage(img) {
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    const id = ctx.getImageData(0, 0, W, H);
    const loc = locateEchoWord(id);
    if (!loc.box) return { ok: false, reason: loc.reason };

    const [x0, y0, x1, y1] = loc.box;
    const bh = y1 - y0 + 1, pad = Math.round(bh * 0.35), k = 60 / bh;
    const c = document.createElement('canvas');
    c.width = Math.round((x1 - x0 + 1 + pad * 2) * k);
    c.height = Math.round((bh + pad * 2) * k);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(cv, x0 - pad, y0 - pad, x1 - x0 + 1 + pad * 2, bh + pad * 2, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = Math.min(d.data[i], d.data[i + 1], d.data[i + 2]) > 150 ? 0 : 255;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
      d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);

    const S = window.BombLogic && window.BombLogic.search;
    if (!S || typeof S.ensureOCRWorker !== 'function') {
      return { ok: false, reason: 'OCR unavailable — type the word manually.' };
    }
    const worker = await S.ensureOCRWorker();
    await worker.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', tessedit_pageseg_mode: '7' });
    const word = String((await worker.recognize(c))?.data?.text || '').replace(/[^A-Z]/g, '');
    return { ok: Boolean(word), word, letters: loc.letters, reason: word ? '' : 'Could not read the word — type it below.' };
  }

  window.EchoSolver = { SAMPLE_PAIRS, parseEchoPairs, lookupEcho, locateEchoWord };

  if (typeof document === 'undefined' || !window.ModuleKit) return;

  const K = window.ModuleKit;
  const { $, esc } = K;

  function loadList() {
    try { return localStorage.getItem(ECHO_KEY) || ''; } catch { return ''; }
  }
  function saveList(v) {
    try { localStorage.setItem(ECHO_KEY, v); } catch {}
  }

  const state = { list: loadList(), word: '', log: [], thumb: '', status: { text: '', ok: null }, busy: false };

  function renderUI() {
    K.injectBase();
    const section = $('echoSection');
    if (!section) return;
    section.innerHTML = `
      <div class="mk-shell">
        <div class="mk-head">
          <div class="mk-title"><span>🔁</span> Echo Solver <span class="mk-pill">10 Stages · Directed Pairs</span></div>
          <div class="mk-actions">
            <button class="mk-btn" type="button" data-act="clear">Clear</button>
            <button class="mk-btn gold" type="button" data-act="sample">⚡ Sample</button>
          </div>
        </div>
        <div class="mk-layout">
          <div>
            <div class="mk-card">
              <div class="mk-card-title">Echo Screenshot &amp; Word List</div>
              <input type="file" id="echoFileInput" accept="image/*" style="display:none;">
              <div id="echoDropzone" class="mk-dropzone">
                <div class="mk-drop-icon">CONGA → ?</div>
                <div class="mk-drop-title">Click, drop or <kbd>Ctrl+V</kbd> the Echo screenshot</div>
                <div class="mk-drop-sub">Reads the <b>shown word</b> for each stage and finds its target word</div>
              </div>
              <div id="echoThumb" style="margin-bottom:8px;"></div>
              <div id="echoStatus"></div>
              <div class="mk-row" style="justify-content:space-between; margin-bottom:4px;">
                <label class="mk-label" for="echoPairsInput" style="margin:0;">Helper Word List (shown → enter)</label>
                <span id="echoPairCount" class="mk-dim">0 pairs</span>
              </div>
              <textarea id="echoPairsInput" class="mk-textarea" style="min-height:110px;" spellcheck="false" placeholder="COYLY → CHACE&#10;HABIT → PLONK&#10;…">${esc(state.list)}</textarea>
              <label class="mk-label" for="echoWordInput">Shown Word:</label>
              <input id="echoWordInput" list="echoWordDatalist" type="text" class="mk-input" style="width:100%; margin-top:5px; text-transform:uppercase; font-weight:700;" value="${esc(state.word)}" placeholder="e.g. CONGA" spellcheck="false" autocomplete="off">
              <datalist id="echoWordDatalist"></datalist>
            </div>
          </div>
          <div>
            <div class="mk-banner">
              <div class="mk-banner-row">
                <div>
                  <div class="mk-banner-lbl" id="echoAnswerLbl">Enter Word</div>
                  <div id="echoAnswer" class="mk-answer"></div>
                  <div id="echoStats" class="mk-stats"></div>
                </div>
                <button id="echoCopyBtn" class="mk-btn gold" type="button" data-act="copy">📋 Copy</button>
              </div>
            </div>
            <details class="mk-details" open>
              <summary>Stages So Far</summary>
              <div id="echoWorking"></div>
            </details>
          </div>
        </div>
      </div>
    `;
    K.wirePictures({
      sectionId: 'echoSection',
      dropzoneId: 'echoDropzone',
      inputId: 'echoFileInput',
      onPictures: handlePictures
    });
    $('echoPairsInput').addEventListener('input', (e) => {
      state.list = e.target.value;
      saveList(state.list);
      update();
    });
    $('echoWordInput').addEventListener('input', (e) => {
      state.word = e.target.value.toUpperCase();
      update();
    });
    section.addEventListener('click', onClick);
    update();
  }

  async function handlePictures(items) {
    const item = items && items[0];
    if (!item || !item.img) return;
    state.thumb = item.uri || '';
    if (state.busy) return;
    state.busy = true;
    state.status = { text: 'Reading the word…', ok: null };
    update();
    try {
      const res = await readEchoImage(item.img);
      if (!res.ok) {
        state.status = { text: `⚠ ${res.reason}`, ok: false };
      } else {
        state.word = res.word;
        const wEl = $('echoWordInput');
        if (wEl) wEl.value = res.word;
        const parsed = parseEchoPairs(state.list);
        const hit = lookupEcho(parsed, res.word);
        state.status = !parsed.pairs.length
          ? { text: `✓ Read ${res.word}. Paste the helper word list to get its pair.`, ok: null }
          : hit && hit.to
            ? { text: `✓ Read ${res.word}${hit.exact ? '' : ` — matched closest list entry ${hit.from}`}.`, ok: hit.exact }
            : { text: `⚠ Read ${res.word}, not found on the left of any pair.`, ok: false };
      }
    } catch (e) {
      state.status = { text: `⚠ ${e.message} — type the word below.`, ok: false };
    } finally {
      state.busy = false;
      update();
    }
  }

  function update() {
    const st = $('echoStatus');
    if (st) st.innerHTML = state.status.text ? `<div class="mk-status ${state.status.ok === false ? 'bad' : state.status.ok ? 'ok' : ''}">${esc(state.status.text)}</div>` : '';
    const th = $('echoThumb');
    if (th) th.innerHTML = state.thumb ? `<div class="mk-chip"><img src="${state.thumb}" alt="echo" class="mk-thumb"><span>${esc(state.word || 'Echo picture')}</span><button type="button" class="mk-x" data-act="clear-thumb">✕</button></div>` : '';

    const parsed = parseEchoPairs(state.list);
    const cnt = $('echoPairCount');
    if (cnt) cnt.textContent = `${parsed.pairs.length} pairs${parsed.dupes.length ? ` · ⚠ ${parsed.dupes.join(', ')} duplicate` : ''}`;
    const dl = $('echoWordDatalist');
    if (dl) dl.innerHTML = parsed.pairs.map((p) => `<option value="${esc(p.from)}">`).join('');

    const hit = lookupEcho(parsed, state.word);
    const answer = hit && hit.to ? hit.to : '';
    if (hit && hit.to && (!state.log.length || state.log[state.log.length - 1].from !== hit.from)) {
      state.log = [...state.log, { from: hit.from, to: hit.to }].slice(-10);
    }

    const lblEl = $('echoAnswerLbl');
    if (lblEl) lblEl.textContent = `Enter — Stage ${Math.min(10, Math.max(1, state.log.length))} of 10`;

    const ansEl = $('echoAnswer');
    const statsEl = $('echoStats');
    const copyBtn = $('echoCopyBtn');
    const workEl = $('echoWorking');

    const placeholder = !parsed.pairs.length ? 'PASTE THE ECHO WORD LIST'
      : state.busy ? '📷 READING…'
      : !state.word ? `STAGE ${Math.min(10, state.log.length + 1)}: PASTE PICTURE OR TYPE WORD`
      : hit && hit.onRight ? `${state.word} IS ONLY ON THE RIGHT (${hit.onRight} → ${state.word})`
      : 'NOT ON THE LIST — CHECK WORD';

    if (ansEl) ansEl.innerHTML = answer ? esc(answer) : `<span class="ph">${esc(placeholder)}</span>`;
    if (statsEl) statsEl.textContent = hit && hit.to ? `${hit.from} → ${hit.to}${hit.exact ? '' : ' · CLOSEST MATCH'}` : `${parsed.pairs.length} PAIRS`;
    if (copyBtn) copyBtn.dataset.copy = answer;

    if (workEl) {
      let html = state.log.length
        ? state.log.map((e, i) => `<div style="font-family:var(--font-mono);font-size:12.5px;">Stage ${i + 1}: ${esc(e.from)} → <b>${esc(e.to)}</b></div>`).join('')
        : '<div class="mk-dim">Solved stage history appears here.</div>';
      if (hit && hit.near && hit.near.length) {
        html += `<div class="mk-dim" style="margin-top:6px;">Close words on list: ${esc(hit.near.join(', '))}</div>`;
      }
      workEl.innerHTML = html;
    }
  }

  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'clear') {
      state.word = ''; state.log = []; state.thumb = ''; state.status = { text: '', ok: null };
      if ($('echoWordInput')) $('echoWordInput').value = '';
      update();
    } else if (act === 'sample') {
      state.list = SAMPLE_PAIRS;
      state.word = 'COYLY';
      state.log = [];
      state.status = { text: '', ok: null };
      saveList(state.list);
      if ($('echoPairsInput')) $('echoPairsInput').value = state.list;
      if ($('echoWordInput')) $('echoWordInput').value = state.word;
      update();
    } else if (act === 'clear-thumb') {
      state.thumb = ''; update();
    } else if (act === 'copy') {
      const val = btn.dataset.copy || '';
      if (val) K.copyText(val, btn, '📋 Copy');
    }
  }

  window.addEventListener('ktane:manuals-synced', (e) => {
    const m = e.detail?.state?.manuals;
    if (m && typeof m.echo_pairs === 'string' && m.echo_pairs !== state.list) {
      state.list = m.echo_pairs;
      if ($('echoPairsInput')) $('echoPairsInput').value = state.list;
      update();
    }
  });

  window.initEchoModule = function () {
    renderUI();
    try { window.BombLogic?.search?.preWarmOCR?.(); } catch {}
  };
})();
