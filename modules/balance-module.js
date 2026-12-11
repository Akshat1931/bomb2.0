/**
 * Balance (Chemistry Equation) Solver Module for Bomb 2.0
 * Ported from Mann-Upadhyay-12/Bomb (balanceSolver.js + balanceVision.js + index.jsx)
 *
 * Balances chemical equations via exact BigInt rational RREF nullspace,
 * splits screenshot equation at the orange arrow, enlarges subscripts onto
 * baseline, reads glyph-by-glyph with hole/stem disambiguation + OCR repair.
 */
(function () {
  'use strict';

  const ELEMENTS = new Set((
    'H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr ' +
    'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg ' +
    'Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'
  ).split(' '));

  const RARE_ELEMENTS = new Set((
    'Sc Ga Ge Y Zr Nb Tc Ru Rh Pd Cd In Te La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta Re Os Ir Tl Po At Fr Ac ' +
    'Th Pa Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'
  ).split(' '));

  const SUB = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' };
  const SUP = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/g;
  const ARROW_RE = /\s*(?:<=>|<->|⇌|⇄|⟶|⟹|→|⇒|➔|➜|➝|-+>|=+>|—+>|–+>|—|–|=)\s*/;
  const SAMPLE_EQUATION = 'KNO3 → KNO2 + O2';

  function normalizeEquation(text) {
    return String(text || '')
      .replace(/[₀-₉]/g, (c) => SUB[c])
      .replace(SUP, '')
      .replace(/[·•∙*]/g, '.')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function mergeCounts(into, from, mult) {
    for (const [el, n] of Object.entries(from)) into[el] = (into[el] || 0) + n * mult;
  }

  function parseFormula(raw) {
    let s = String(raw || '').trim();
    const lead = s.match(/^(\d+)\s*(?=[A-Z(\[])/);
    let given = 1;
    if (lead) { given = Number(lead[1]); s = s.slice(lead[0].length); }
    if (!s) throw new Error(`empty formula "${raw}"`);

    const parts = s.split('.');
    const total = {};
    for (let part of parts) {
      let mult = 1;
      const hm = part.match(/^(\d+)(?=[A-Z(\[])/);
      if (hm) { mult = Number(hm[1]); part = part.slice(hm[0].length); }
      let i = 0;
      const readNum = () => {
        const m = part.slice(i).match(/^\d+/);
        if (!m) return 1;
        i += m[0].length;
        return Number(m[0]);
      };
      const group = () => {
        const counts = {};
        while (i < part.length) {
          const ch = part[i];
          if (ch === '(' || ch === '[' || ch === '{') {
            i++;
            const inner = group();
            if (!/[)\]}]/.test(part[i] || '')) throw new Error(`missing ")" in "${raw}"`);
            i++;
            mergeCounts(counts, inner, readNum());
          } else if (ch === ')' || ch === ']' || ch === '}') {
            return counts;
          } else if (/[A-Z]/.test(ch)) {
            let sym = ch; i++;
            if (/[a-z]/.test(part[i] || '') && ELEMENTS.has(ch + part[i])) { sym += part[i]; i++; }
            else if (/[a-z]/.test(part[i] || '') && !ELEMENTS.has(sym)) { sym += part[i]; i++; }
            if (!ELEMENTS.has(sym)) throw new Error(`unknown element "${sym}" in "${raw}"`);
            const n = readNum();
            counts[sym] = (counts[sym] || 0) + n;
          } else if (/\s/.test(ch)) {
            i++;
          } else {
            throw new Error(`unexpected "${ch}" in "${raw}"`);
          }
        }
        return counts;
      };
      const c = group();
      if (i < part.length) throw new Error(`unexpected "${part[i]}" in "${raw}"`);
      mergeCounts(total, c, mult);
    }
    if (!Object.keys(total).length) throw new Error(`no elements in "${raw}"`);
    return { formula: s, counts: total, given };
  }

  function splitEquation(text) {
    const t = normalizeEquation(text);
    const m = t.match(ARROW_RE);
    if (!m) throw new Error('no arrow found (use → or ->)');
    const left = t.slice(0, m.index), right = t.slice(m.index + m[0].length);
    const side = (s) => s.split(/\s+\+\s+|\s*\+\s*(?=\d*\s*[A-Z(\[])/).map((x) => x.trim()).filter(Boolean);
    const reactants = side(left), products = side(right);
    if (!reactants.length || !products.length) throw new Error('need species on both sides of the arrow');
    return { reactants, products };
  }

  const babs = (a) => (a < 0n ? -a : a);
  const bgcd = (a, b) => { a = babs(a); b = babs(b); while (b) [a, b] = [b, a % b]; return a; };
  const frac = (n, d = 1n) => { if (d < 0n) { n = -n; d = -d; } const g = bgcd(n, d) || 1n; return [n / g, d / g]; };
  const fsub = (a, b) => frac(a[0] * b[1] - b[0] * a[1], a[1] * b[1]);
  const fmul = (a, b) => frac(a[0] * b[0], a[1] * b[1]);
  const fdiv = (a, b) => frac(a[0] * b[1], a[1] * b[0]);

  function nullSpace(M, cols) {
    const A = M.map((r) => r.map((v) => frac(BigInt(v))));
    const rows = A.length;
    const pivots = [];
    let r = 0;
    for (let c = 0; c < cols && r < rows; c++) {
      let p = -1;
      for (let k = r; k < rows; k++) if (A[k][c][0] !== 0n) { p = k; break; }
      if (p < 0) continue;
      [A[r], A[p]] = [A[p], A[r]];
      const pv = A[r][c];
      A[r] = A[r].map((x) => fdiv(x, pv));
      for (let k = 0; k < rows; k++) {
        if (k === r || A[k][c][0] === 0n) continue;
        const f = A[k][c];
        A[k] = A[k].map((x, j) => fsub(x, fmul(f, A[r][j])));
      }
      pivots.push(c);
      r++;
    }
    const free = [];
    for (let c = 0; c < cols; c++) if (!pivots.includes(c)) free.push(c);
    return free.map((fc) => {
      const v = Array.from({ length: cols }, () => frac(0n));
      v[fc] = frac(1n);
      pivots.forEach((pc, i) => { v[pc] = frac(-A[i][fc][0], A[i][fc][1]); });
      return v;
    });
  }

  function toIntegers(v) {
    let l = 1n;
    v.forEach(([, d]) => { l = (l * d) / bgcd(l, d); });
    let ints = v.map(([n, d]) => (n * l) / d);
    const g = ints.reduce((a, b) => bgcd(a, b), 0n) || 1n;
    ints = ints.map((x) => x / g);
    if (ints.every((x) => x <= 0n)) ints = ints.map((x) => -x);
    return ints;
  }

  function balanceEquation(text) {
    let reactants, products;
    try { ({ reactants, products } = splitEquation(text)); } catch (e) { return { ok: false, error: e.message }; }
    let species;
    try {
      species = [
        ...reactants.map((f) => ({ ...parseFormula(f), side: 'L' })),
        ...products.map((f) => ({ ...parseFormula(f), side: 'R' }))
      ];
    } catch (e) {
      return { ok: false, error: e.message };
    }
    const elements = Array.from(new Set(species.flatMap((s) => Object.keys(s.counts))));
    const leftEls = new Set(species.filter((s) => s.side === 'L').flatMap((s) => Object.keys(s.counts)));
    const rightEls = new Set(species.filter((s) => s.side === 'R').flatMap((s) => Object.keys(s.counts)));
    const oneSided = elements.filter((e) => !leftEls.has(e) || !rightEls.has(e));
    if (oneSided.length) return { ok: false, species, elements, error: `${oneSided.join(', ')} only appears on one side — check the equation` };

    const M = elements.map((el) => species.map((s) => (s.side === 'L' ? 1 : -1) * (s.counts[el] || 0)));
    const basis = nullSpace(M, species.length);
    if (!basis.length) return { ok: false, species, elements, error: 'this equation cannot be balanced' };

    let ints;
    if (basis.length === 1) {
      ints = toIntegers(basis[0]);
    } else {
      let sum = basis[0].map(() => frac(0n));
      basis.forEach((b) => { sum = sum.map((x, i) => frac(x[0] * b[i][1] + b[i][0] * x[1], x[1] * b[i][1])); });
      ints = toIntegers(sum);
    }
    if (ints.some((x) => x <= 0n)) return { ok: false, species, elements, error: 'no all-positive solution — check the formulas' };

    const coefficients = ints.map(Number);
    const fmt = (s, i) => `${coefficients[i]} ${s.formula}`;
    const L = species.map((s, i) => (s.side === 'L' ? fmt(s, i) : null)).filter(Boolean);
    const R = species.map((s, i) => (s.side === 'R' ? fmt(s, i) : null)).filter(Boolean);
    const tallies = elements.map((el) => ({
      el,
      left: species.reduce((a, s, i) => a + (s.side === 'L' ? (s.counts[el] || 0) * coefficients[i] : 0), 0),
      right: species.reduce((a, s, i) => a + (s.side === 'R' ? (s.counts[el] || 0) * coefficients[i] : 0), 0)
    }));
    return {
      ok: true,
      coefficients,
      species,
      elements,
      tallies,
      ambiguous: basis.length > 1,
      balanced: `${L.join(' + ')} → ${R.join(' + ')}`,
      answer: coefficients.join(' ')
    };
  }

  function fixOcrFormulaSide(text, { keepUnknown = false } = {}) {
    let s = String(text || '')
      .replace(/[₀-₉]/g, (c) => SUB[c])
      .replace(keepUnknown ? /[^A-Za-z0-9()+\[\]. ?]/g : /[^A-Za-z0-9()+\[\]. ]/g, '')
      .trim();
    s = s.replace(/(^|[^0-9])0/g, '$1O');
    s = s.replace(/z/g, '2').replace(/Z(?![nr])/g, '2');
    s = s.replace(/(^|[^A-Za-z])[Il1|]([a-z])/g, (m, pre, b) => (!ELEMENTS.has('I' + b) && ELEMENTS.has('L' + b) ? pre + 'L' + b : m));
    s = s.replace(/([A-Z])[Il|]/g, (m, a) => (ELEMENTS.has(a + 'l') && !ELEMENTS.has(a + 'i') ? a + 'l' : m));
    s = s.replace(/\|/g, 'l');
    s = s.replace(/(^|[^A-Za-z])l/g, '$1I');
    s = s.replace(/([A-Z][a-z])([a-z])/g, (m, ab, c) => (ELEMENTS.has(ab) && !'sgzbq'.includes(c) ? ab + (c === 'l' ? 'I' : c.toUpperCase()) : m));
    s = [...s].map((ch, i, arr) => {
      const a = arr[i - 1], next = arr[i + 1];
      const pair = /[A-Z]/.test(ch) && a && /[A-Z]/.test(a) && !(next && /[a-z]/.test(next));
      return pair && !ELEMENTS.has(ch) && ELEMENTS.has(a + ch.toLowerCase()) ? ch.toLowerCase() : ch;
    }).join('');
    s = s.replace(/([A-Z])r/g, (m, a) => ((!ELEMENTS.has(a + 'r') || RARE_ELEMENTS.has(a + 'r')) && ELEMENTS.has(a + 'i') ? a + 'i' : m));
    s = s.replace(/\s*\+\s*/g, ' + ').replace(/([A-Za-z0-9)\]])\s+(?=[0-9a-z)])/g, '$1');
    return s;
  }

  function printable(text, r) {
    if (!r.ok) return false;
    const t = normalizeEquation(text);
    if (/[A-Za-z)\]]1(?![0-9])/.test(t) || /[0-9]{3,}/.test(t)) return false;
    if (/[A-Za-z)\]]0/.test(t) || /(^|[\s+→])0/.test(t) || (t.match(/[A-Za-z)\]][0-9]+/g) || []).some((m) => Number(m.slice(1)) > 40)) return false;
    if (/([A-Z][a-z]?)\1(?![a-z])[0-9]/.test(t)) return false;
    if (/\([A-Z][a-z]?[0-9]*\)/.test(t)) return false;
    if (r.species.some((sp) => Object.entries(sp.counts).some(([el, n]) => n > 12 && !['C', 'H', 'O'].includes(el)))) return false;
    if (r.elements.some((e) => RARE_ELEMENTS.has(e))) return false;
    if (r.species.some((sp) => { const els = Object.keys(sp.counts); return els.length === 1 && ![1, 2, 3, 4, 8].includes(sp.counts[els[0]]); })) return false;
    return r.coefficients.every((c) => c <= 99);
  }

  function readsBalanced(text) {
    return printable(text, balanceEquation(text));
  }

  const OCR_ALTERNATIVES = {
    S: '35', s: '35', g: '39', B: '83', Z: '2', z: '2', G: '6', b: '6', q: '9', A: '4', T: '7',
    O: '0', o: '0', D: 'OP', Q: 'O', I: '1l', l: '1I', 1: 'lI', t: 'l', 3: '8', 8: '3', 6: '8', 5: '3',
    '?': '23456789', d: 'a', 0: 'O'
  };

  function sideElements(side) {
    try {
      const terms = side.split(/\s*\+\s*/).map((t) => t.trim()).filter(Boolean);
      if (!terms.length) return null;
      const els = new Set();
      for (const t of terms) Object.keys(parseFormula(t).counts).forEach((e) => els.add(e));
      return [...els].sort().join(',');
    } catch {
      return null;
    }
  }

  function sideVariants(side, maxEdits) {
    const out = new Map();
    const add = (t, e) => { if (!out.has(t) || out.get(t) > e) out.set(t, e); };
    const walk = (t, from, e) => {
      add(t, e);
      if (e >= maxEdits) return;
      for (let i = from; i < t.length; i++) {
        const alts = OCR_ALTERNATIVES[t[i]];
        if (!alts) continue;
        for (const a of alts) walk(t.slice(0, i) + a + t.slice(i + 1), i + 1, e + 1);
        if (t[i] === '?') walk(t.slice(0, i) + t.slice(i + 1), i, e + 1);
      }
    };
    walk(side, 0, 0);
    for (const [t, e] of [...out]) {
      if (e >= maxEdits) continue;
      let depth = 0, open = -1;
      for (let i = 0; i < t.length; i++) {
        if (t[i] === '(') { depth++; open = i; }
        else if (t[i] === ')') {
          if (depth) { depth--; continue; }
          const start = t.lastIndexOf('+', i) + 1;
          for (let k = start; k < i; k++) {
            if (!/[A-Z]/.test(t[k])) continue;
            const cost = /^\s*$/.test(t.slice(start, k)) ? 2 : 1;
            if (e + cost <= maxEdits) add(t.slice(0, k) + '(' + t.slice(k), e + cost);
          }
          break;
        }
      }
      if (depth === 1 && open >= 0) {
        const end = t.indexOf('+', open) < 0 ? t.length : t.indexOf('+', open);
        for (let k = open + 2; k <= end; k++) add(t.slice(0, k).replace(/\s+$/, '') + ')' + t.slice(k), e + 1);
      }
    }
    return out;
  }

  function repairEquation(lefts, rights, maxEdits = 2, accept = () => true) {
    const collect = (list) => {
      const m = new Map();
      list.filter(Boolean).forEach((side, rank) => {
        for (const [t, e] of sideVariants(side, maxEdits)) {
          const prev = m.get(t);
          if (prev && (prev.e < e || (prev.e === e && prev.rank <= rank))) continue;
          const key = sideElements(t);
          if (key) m.set(t, { t, e, rank, key });
        }
      });
      return [...m.values()];
    };
    const L = collect(lefts), R = collect(rights);
    const byKey = new Map();
    for (const r of R) { if (!byKey.has(r.key)) byKey.set(r.key, []); byKey.get(r.key).push(r); }
    const pairs = [];
    for (const l of L) for (const r of byKey.get(l.key) || []) if (l.e + r.e <= maxEdits) pairs.push([l, r]);
    pairs.sort((a, b) => (a[0].e + a[1].e) - (b[0].e + b[1].e) || (a[0].rank + a[1].rank) - (b[0].rank + b[1].rank));
    let found = null;
    for (const [l, r] of pairs) {
      const edits = l.e + r.e, rank = l.rank + r.rank;
      if (found && (edits > found.edits || rank > found.rank)) break;
      const equation = `${l.t.replace(/\s*\+\s*/g, ' + ')} → ${r.t.replace(/\s*\+\s*/g, ' + ')}`;
      const res = balanceEquation(equation);
      if (!printable(equation, res) || res.ambiguous || !accept(equation)) continue;
      if (!found) found = { equation, edits, rank };
      else if (found.equation !== equation) return null;
    }
    return found && { equation: found.equation, edits: found.edits };
  }

  // ── Screenshot Vision & Subscript OCR Pipeline ──────────────
  const isArrowPx = (r, g, b) => r > 190 && g > 140 && b < 175 && r - b > 55;
  const isTextPx = (r, g, b) => r > 150 && g > 150 && b > 150 && Math.max(r, g, b) - Math.min(r, g, b) < 45;

  function joinCanvases(a, b) {
    const gap = Math.round(a.height * 0.25);
    const c = document.createElement('canvas');
    c.width = a.width + gap + b.width;
    c.height = Math.max(a.height, b.height);
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(a, 0, 0);
    x.drawImage(b, a.width + gap, 0);
    return c;
  }

  function locateEquation(img) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const sc = Math.min(1, 900 / Math.max(iw, ih));
    const W = Math.max(1, Math.round(iw * sc)), H = Math.max(1, Math.round(ih * sc));
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;

    const yA = Math.floor(H * 0.20), yB = Math.ceil(H * 0.94), xA = Math.floor(W * 0.03), xB = Math.ceil(W * 0.97);
    const rowInk = new Array(H).fill(0);
    for (let y = yA; y < yB; y++) for (let x = xA; x < xB; x++) {
      const i = (y * W + x) * 4;
      if (isTextPx(d[i], d[i + 1], d[i + 2]) || isArrowPx(d[i], d[i + 1], d[i + 2])) rowInk[y]++;
    }
    const allBands = [];
    let cur = null;
    for (let y = yA; y < yB; y++) {
      if (rowInk[y] > 1) {
        if (!cur) cur = { y0: y, y1: y, ink: 0, arrow: 0 };
        cur.y1 = y;
        cur.ink += rowInk[y];
        for (let x = xA; x < xB; x++) {
          const i = (y * W + x) * 4;
          if (isArrowPx(d[i], d[i + 1], d[i + 2])) cur.arrow++;
        }
      } else if (cur) { allBands.push(cur); cur = null; }
    }
    if (cur) allBands.push(cur);
    let best = null;
    for (const b of allBands) {
      if (!best || (b.arrow > 0) > (best.arrow > 0) || ((b.arrow > 0) === (best.arrow > 0) && b.ink > best.ink)) best = b;
    }
    if (!best) return { ok: false, reason: 'No equation text found — crop or paste the Balance module screenshot.' };

    const lineH = best.y1 - best.y0 + 1;
    const extraBands = allBands.filter((b) => b !== best && b.y1 - b.y0 + 1 >= lineH * 0.5 && b.ink >= best.ink * 0.05);
    const pad = Math.max(3, Math.round((best.y1 - best.y0) * 0.25));
    const ty0 = Math.max(0, best.y0 - pad), ty1 = Math.min(H - 1, best.y1 + pad);

    let ax0 = W, ax1 = -1;
    const colText = new Array(W).fill(0);
    for (let x = xA; x < xB; x++) {
      let arrow = 0;
      for (let y = ty0; y <= ty1; y++) {
        const i = (y * W + x) * 4;
        if (isArrowPx(d[i], d[i + 1], d[i + 2])) arrow++;
        else if (isTextPx(d[i], d[i + 1], d[i + 2])) colText[x]++;
      }
      if (arrow >= 1) { if (x < ax0) ax0 = x; if (x > ax1) ax1 = x; }
    }
    if (ax1 >= ax0) {
      const lumAt = (x, y) => { const i = (y * W + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
      const arrowRows = (x) => {
        let r0 = H, r1 = -1;
        for (let y = ty0; y <= ty1; y++) { const i = (y * W + x) * 4; if (isArrowPx(d[i], d[i + 1], d[i + 2])) { if (y < r0) r0 = y; r1 = y; } }
        return [r0, r1];
      };
      const onlyIn = (x, [r0, r1]) => {
        let n = 0;
        for (let y = ty0; y <= ty1; y++) if (lumAt(x, y) > 115) { if (y < r0 - 1 || y > r1 + 1) return false; n++; }
        return n > 0;
      };
      const left = arrowRows(ax0), right = arrowRows(ax1), reach = Math.max(2, Math.round((ty1 - ty0) * 0.12));
      for (let k = 0; k < reach && ax0 - 1 >= xA && onlyIn(ax0 - 1, left); k++) ax0--;
      for (let k = 0; k < reach && ax1 + 1 < xB && onlyIn(ax1 + 1, right); k++) ax1++;
    }

    let tx0 = W, tx1 = -1;
    for (let x = xA; x < xB; x++) if (colText[x] > 0 || (x >= ax0 && x <= ax1)) { if (x < tx0) tx0 = x; if (x > tx1) tx1 = x; }
    if (tx1 < 0) return { ok: false, reason: 'No equation text found.' };

    const crop = (x0, x1) => {
      const w = Math.max(1, x1 - x0 + 1), h = ty1 - ty0 + 1;
      const f = Math.max(2, Math.round(110 / h));
      const P = 20;
      const small = document.createElement('canvas'); small.width = w; small.height = h;
      const sctx = small.getContext('2d');
      const out = sctx.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = ((ty0 + y) * W + x0 + x) * 4, o = (y * w + x) * 4;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const v = isArrowPx(r, g, b) ? 255 : Math.max(0, Math.min(255, 255 - (lum - 45) * 1.6));
        out.data[o] = out.data[o + 1] = out.data[o + 2] = v; out.data[o + 3] = 255;
      }
      sctx.putImageData(out, 0, 0);
      const c = document.createElement('canvas'); c.width = w * f + 2 * P; c.height = h * f + 2 * P;
      const cx = c.getContext('2d');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(small, P, P, w * f, h * f);
      return c;
    };

    const normalized = (x0, x1, by0 = ty0, by1 = ty1, refCapH = 0) => {
      const w = Math.max(1, x1 - x0 + 1), h = by1 - by0 + 1;
      const mask = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = ((by0 + y) * W + x0 + x) * 4;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        mask[y * w + x] = !isArrowPx(r, g, b) && (0.299 * r + 0.587 * g + 0.114 * b) > 115 ? 1 : 0;
      }
      const lab = new Int32Array(w * h), comps = [];
      for (let s0 = 0; s0 < w * h; s0++) {
        if (!mask[s0] || lab[s0]) continue;
        const id = comps.length + 1, st = [s0]; lab[s0] = id;
        let cx0 = w, cy0 = h, cx1 = -1, cy1 = -1, n = 0;
        while (st.length) {
          const q = st.pop(), qx = q % w, qy = (q / w) | 0; n++;
          if (qx < cx0) cx0 = qx; if (qx > cx1) cx1 = qx; if (qy < cy0) cy0 = qy; if (qy > cy1) cy1 = qy;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const nx = qx + dx, ny = qy + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const r2 = ny * w + nx;
            if (mask[r2] && !lab[r2]) { lab[r2] = id; st.push(r2); }
          }
        }
        if (n >= 4) comps.push({ x0: cx0, x1: cx1, y0: cy0, y1: cy1, ids: new Set([id]) });
      }
      if (!comps.length) return null;
      comps.sort((a, b) => a.x0 - b.x0);
      const clusters = [];
      for (const c of comps) {
        const last = clusters[clusters.length - 1];
        const ov = last ? Math.min(last.x1, c.x1) - Math.max(last.x0, c.x0) : -1;
        const ovY = last ? Math.min(last.y1, c.y1) - Math.max(last.y0, c.y0) : 0;
        if (last && ov >= Math.min(c.x1 - c.x0, last.x1 - last.x0) * 0.5 && ovY < 0) {
          last.x0 = Math.min(last.x0, c.x0); last.x1 = Math.max(last.x1, c.x1);
          last.y0 = Math.min(last.y0, c.y0); last.y1 = Math.max(last.y1, c.y1);
          c.ids.forEach((i) => last.ids.add(i));
        } else clusters.push({ ...c, ids: new Set(c.ids) });
      }
      const med = (arr) => arr.slice().sort((a, b) => a - b)[arr.length >> 1];
      const lines = () => {
        const letterish = clusters.filter((c) => c.x1 - c.x0 + 1 >= (c.y1 - c.y0 + 1) * 0.4);
        const pool = letterish.length ? letterish : clusters;
        const maxH = Math.max(...pool.map((c) => c.y1 - c.y0 + 1));
        const caps = pool.filter((c) => c.y1 - c.y0 + 1 >= maxH * 0.88);
        const lettersized = clusters.filter((c) => c.y1 - c.y0 + 1 >= maxH * 0.6);
        const capTop = med(caps.map((c) => c.y0));
        const capStart = clusters.filter((c) => c.y1 - c.y0 + 1 >= maxH * 0.75 && c.y0 - capTop <= (c.y1 - c.y0 + 1) * 0.25);
        let base = capStart.length ? Math.min(...capStart.map((c) => c.y1)) : med(lettersized.map((c) => c.y1));
        if (refCapH) base = Math.min(base, capTop + refCapH - 1);
        return { capTop, base, capH: Math.max(4, base - capTop + 1) };
      };
      const splitTouching = (serifs) => {
        const { capTop, capH } = lines();
        const isLower = (top) => top > capTop + capH * 0.15 && top <= capTop + capH * 0.42;
        const SOLID = 170, strong = capH * 0.35;
        const lumOf = (x, y) => { const i = ((by0 + y) * W + x0 + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
        for (let k = clusters.length - 1; k >= 0; k--) {
          const c = clusters[k];
          if (c.x1 - c.x0 + 1 < capH * 0.6 || c.y1 - c.y0 + 1 < capH * (serifs ? 0.75 : 0.6)) continue;
          const mine = (x, y) => mask[y * w + x] && c.ids.has(lab[y * w + x]) && (!c.keep || c.keep(x, y));
          const ch = c.y1 - c.y0 + 1, edge = Math.max(2, Math.round(ch * 0.25));
          const solid = [], gap = [];
          for (let x = c.x0; x <= c.x1; x++) {
            let n = 0, mid = false, top = false, bot = false;
            for (let y = c.y0; y <= c.y1; y++) if (mine(x, y) && lumOf(x, y) > SOLID) {
              n++;
              if (y >= c.y0 + edge && y <= c.y1 - edge) mid = true;
              if (y < c.y0 + edge) top = true; else if (y > c.y1 - edge) bot = true;
            }
            solid.push(n);
            gap.push(n === 0 || (serifs && n <= capH * 0.2 && !mid && !(top && bot)));
          }
          const cuts = [];
          for (let i = 0; i < solid.length;) {
            if (!gap[i]) { i++; continue; }
            let j = i;
            while (j + 1 < solid.length && gap[j + 1]) j++;
            const strokeTop = (q0, q1) => {
              let t = Infinity;
              for (let q = Math.max(0, q0); q <= Math.min(solid.length - 1, q1); q++) {
                for (let y = c.y0; y <= c.y1; y++) if (mine(c.x0 + q, y) && lumOf(c.x0 + q, y) > SOLID) { t = Math.min(t, y); break; }
              }
              return t;
            };
            const insideLowercase = isLower(strokeTop(i - 3, i - 1)) && isLower(strokeTop(j + 1, j + 3));
            if (i > 0 && j < solid.length - 1 && !insideLowercase && Math.max(...solid.slice(0, i)) >= strong && Math.max(...solid.slice(j + 1)) >= strong) {
              let bestCol = i;
              for (let q = i; q <= j; q++) if (solid[q] < solid[bestCol]) bestCol = q;
              const ties = [];
              for (let q = i; q <= j; q++) if (solid[q] === solid[bestCol]) ties.push(q);
              cuts.push(c.x0 + ties[ties.length >> 1]);
            }
            i = j + 1;
          }
          if (!cuts.length) continue;
          const parts = [];
          [c.x0, ...cuts.map((x) => x + 1)].forEach((a, n) => {
            const b = n < cuts.length ? cuts[n] - 1 : c.x1;
            const keep = (x, y) => x >= a && x <= b && (!c.keep || c.keep(x, y));
            let py0 = h, py1 = -1, px0 = w, px1 = -1;
            for (let y = c.y0; y <= c.y1; y++) for (let x = a; x <= b; x++) if (mine(x, y)) {
              if (y < py0) py0 = y; if (y > py1) py1 = y; if (x < px0) px0 = x; if (x > px1) px1 = x;
            }
            if (py1 >= 0) parts.push({ x0: px0, x1: px1, y0: py0, y1: py1, ids: c.ids, keep });
          });
          if (parts.length > 1) clusters.splice(k, 1, ...parts);
        }
      };
      splitTouching(false);
      {
        const { capTop, base, capH } = lines();
        let own = null;
        const on = (p, keep) => mask[p] && own.has(lab[p]) && (!keep || keep(p % w, (p / w) | 0));
        const topInk = (x, keep) => { for (let y = 0; y < h; y++) if (on(y * w + x, keep)) return y; return h; };
        const bbox = (xa0, xb0, keep) => {
          let y0 = h, y1 = -1, xa = w, xb = -1;
          for (let y = 0; y < h; y++) for (let x = xa0; x <= xb0; x++) if (on(y * w + x, keep)) {
            if (y < y0) y0 = y; if (y > y1) y1 = y; if (x < xa) xa = x; if (x > xb) xb = x;
          }
          return y1 < 0 || (y1 - y0 + 1) * (xb - xa + 1) < 6 ? null : { x0: xa, x1: xb, y0, y1, ids: own, keep };
        };
        for (let k = clusters.length - 1; k >= 0; k--) {
          const c = clusters[k];
          if (c.y1 < base + capH * 0.15 || c.x1 - c.x0 + 1 < capH * 0.75) continue;
          own = c.ids;
          const below = [];
          for (let x = c.x0; x <= c.x1; x++) {
            let any = false;
            for (let y = base + 2; y <= c.y1 && !any; y++) any = on(y * w + x);
            below.push(any);
          }
          let subRuns = [];
          for (let i = 0; i < below.length; i++) {
            if (!below[i]) continue;
            const last = subRuns[subRuns.length - 1];
            if (last && i - last[1] <= 2) last[1] = i; else subRuns.push([i, i]);
          }
          const high = capTop + capH * 0.15, low = capTop + capH * 0.4;
          subRuns = subRuns.filter(([a, b]) => {
            let n = 0;
            for (let i = a; i <= b; i++) if (topInk(c.x0 + i) <= high) n++;
            return n / (b - a + 1) < 0.5;
          });
          const strokesIn = (x, from = 0) => {
            let n = 0, prev = false;
            for (let y = from; y < h; y++) { const v = on(y * w + x); if (v && !prev) n++; prev = v; }
            return n;
          };
          const underSerif = new Map();
          const digitBelowGap = (x) => {
            let y = 0;
            while (y < h && !on(y * w + x)) y++;
            if (y >= low) return -1;
            while (y < h && on(y * w + x)) y++;
            while (y < h && !on(y * w + x)) y++;
            return y < h && y >= low && strokesIn(x, y) >= 2 ? y : -1;
          };
          for (const r of subRuns) {
            const tops = [];
            for (let i = r[0]; i <= r[1]; i++) { const t = topInk(c.x0 + i); if (t < h) tops.push(t); }
            const subTop = tops.length ? med(tops) : h;
            const lowCol = (x) => { const t = topInk(x); return t >= low && t < h; };
            let underDiagonal = false;
            const leftCol = (x) => {
              if (lowCol(x)) {
                const t = topInk(x), step = t - topInk(x + 1);
                return t <= subTop + Math.max(1, capH * 0.12) || strokesIn(x) >= 2 || (step >= 0 && step <= 2 && underDiagonal);
              }
              const row = digitBelowGap(x);
              if (row < 0) return false;
              underSerif.set(x, row);
              return true;
            };
            while (r[0] > 0 && leftCol(c.x0 + r[0] - 1)) {
              r[0]--;
              if (strokesIn(c.x0 + r[0]) >= 2) underDiagonal = true;
            }
            while (r[1] < below.length - 1 && lowCol(c.x0 + r[1] + 1)) r[1]++;
          }
          subRuns = subRuns.reduce((acc, r) => {
            const last = acc[acc.length - 1];
            if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]); else acc.push([r[0], r[1]]);
            return acc;
          }, []);
          const shared = new Map();
          const pure = subRuns.map(([a, b]) => {
            const tops = [];
            for (let i = a; i <= b; i++) { const t = topInk(c.x0 + i); if (t < h) tops.push(t); }
            const top = tops.length ? med(tops) : h;
            const tallCol = (i) => topInk(c.x0 + i) < top - capH * 0.15;
            let sa = a, sb = b;
            while (sa < sb && tallCol(sa)) shared.set(c.x0 + sa++, base + 1);
            while (sb > sa && tallCol(sb)) shared.set(c.x0 + sb--, base + 1);
            return [sa, sb];
          });
          for (const [x, row] of underSerif) shared.set(x, row);
          const subKeep = (x, y) => !shared.has(x) || y >= shared.get(x);
          const letterKeep = (x, y) => !shared.has(x) || y < shared.get(x);
          const cuts = [];
          let from = c.x0;
          subRuns.forEach(([a, b], n) => {
            const [sa, sb] = pure[n];
            if (c.x0 + sa > from) cuts.push([from, c.x0 + sa - 1, letterKeep]);
            cuts.push([c.x0 + a, c.x0 + b, subKeep]);
            from = c.x0 + sb + 1;
          });
          if (from <= c.x1) cuts.push([from, c.x1, letterKeep]);
          const parts = [];
          for (const [a, b, keep] of cuts) {
            let s0 = -1;
            for (let x = a; x <= b + 1; x++) {
              const ink = x <= b && topInk(x, keep) < h;
              if (ink && s0 < 0) s0 = x;
              if (!ink && s0 >= 0) { const bb = bbox(s0, x - 1, keep); if (bb) parts.push(bb); s0 = -1; }
            }
          }
          if (parts.length > 1) clusters.splice(k, 1, ...parts);
        }
      }
      splitTouching(true);
      for (let k = clusters.length - 1; k >= 0; k--) {
        const c = clusters[k];
        if (c.x1 !== c.x0 || clusters.length < 2) continue;
        if (clusters.some((o, j) => j !== k && Math.max(o.x0 - c.x1, c.x0 - o.x1) <= 1)) clusters.splice(k, 1);
      }
      {
        const { capTop, base, capH } = lines();
        for (const c of clusters) {
          const own = (x, y) => mask[y * w + x] && c.ids.has(lab[y * w + x]) && (!c.keep || c.keep(x, y));
          const rowInk = (y) => { let n = 0; for (let x = c.x0; x <= c.x1; x++) if (own(x, y)) n++; return n; };
          let n = 0, y = c.y0;
          while (y <= c.y1 && rowInk(y)) n += rowInk(y++);
          if (y > c.y1 || n > Math.max(3, (capH * 0.12) ** 2)) continue;
          while (y <= c.y1 && !rowInk(y)) y++;
          if (y <= c.y1) c.y0 = y;
        }
        for (let k = clusters.length - 1; k >= 0; k--) {
          const c = clusters[k];
          if (clusters.length < 2 || c.x1 - c.x0 > 1 || c.y1 - c.y0 + 1 > capH * 0.3 || c.y0 < capTop + capH * 0.4) continue;
          if (clusters.some((o, j) => j !== k && Math.max(o.x0 - c.x1, c.x0 - o.x1) <= 1)) clusters.splice(k, 1);
        }
        for (let k = clusters.length - 1; k >= 1; k--) {
          const c = clusters[k], o = clusters[k - 1];
          if (c.y1 - c.y0 + 1 > capH * 0.35 || c.y0 < capTop + capH * 0.55 || c.y1 > base + capH * 0.1) continue;
          if (c.x0 - o.x1 > 2 || o.y1 - o.y0 + 1 < capH * 0.6) continue;
          const A = { ...o }, B = { ...c };
          const inA = (x, y) => x >= A.x0 && x <= A.x1 && A.ids.has(lab[y * w + x]) && (!A.keep || A.keep(x, y));
          const inB = (x, y) => x >= B.x0 && x <= B.x1 && B.ids.has(lab[y * w + x]) && (!B.keep || B.keep(x, y));
          o.ids = new Set([...A.ids, ...B.ids]);
          o.keep = (x, y) => inA(x, y) || inB(x, y);
          o.x1 = Math.max(A.x1, B.x1); o.y0 = Math.min(A.y0, B.y0); o.y1 = Math.max(A.y1, B.y1);
          clusters.splice(k, 1);
        }
      }
      {
        const { capTop, base, capH } = lines();
        for (let k = clusters.length - 1; k >= 0; k--) {
          const c = clusters[k], cw = c.x1 - c.x0 + 1, chh = c.y1 - c.y0 + 1;
          if (cw > capH * 0.4 || chh > capH * 0.35 || c.y1 > capTop + capH * 0.4 || cw > chh * 2 || chh > cw * 2) continue;
          const mid = (c.x0 + c.x1) / 2;
          let bestIdx = -1;
          clusters.forEach((o, j) => {
            if (j === k || o.x0 - 2 > mid || o.x1 + 2 < mid || o.y0 <= c.y1 || o.y1 - o.y0 + 1 < capH * 0.45) return;
            if (o.x1 - o.x0 + 1 > capH * 0.65 || o.y0 > capTop + capH * 0.45 || Math.abs(o.y1 - base) > capH * 0.1) return;
            if (bestIdx < 0 || Math.abs((o.x0 + o.x1) / 2 - mid) < Math.abs((clusters[bestIdx].x0 + clusters[bestIdx].x1) / 2 - mid)) bestIdx = j;
          });
          if (bestIdx < 0) continue;
          const o = clusters[bestIdx], oIds = o.ids, oKeep = o.keep, dot = c;
          const inDot = (x, y) => x >= dot.x0 && x <= dot.x1 && y >= dot.y0 && y <= dot.y1 && dot.ids.has(lab[y * w + x]) && (!dot.keep || dot.keep(x, y));
          o.ids = new Set([...oIds, ...dot.ids]);
          o.keep = (x, y) => inDot(x, y) || (oIds.has(lab[y * w + x]) && (!oKeep || oKeep(x, y)));
          o.x0 = Math.min(o.x0, dot.x0); o.x1 = Math.max(o.x1, dot.x1); o.y0 = Math.min(o.y0, dot.y0);
          clusters.splice(k, 1);
        }
      }

      const { capTop, base, capH } = lines();
      clusters.forEach((c) => {
        const ch = c.y1 - c.y0 + 1;
        c.sub = ch < capH * 0.85 && (((c.y0 - capTop) > capH * 0.42 && c.y1 >= base - capH * 0.08) || ((c.y0 - capTop) > capH * 0.25 && c.y1 > base + capH * 0.1));
      });

      const glyphs = clusters.map((c, k) => {
        const cw = c.x1 - c.x0 + 1, chh = c.y1 - c.y0 + 1;
        const scale = 64 / Math.max(chh, capH * (c.sub ? 0 : 0.6));
        const PAD = 18;
        const gc = document.createElement('canvas');
        gc.width = Math.round(cw * scale) + 2 * PAD; gc.height = Math.round(chh * scale) + 2 * PAD;
        const gctx = gc.getContext('2d');
        gctx.fillStyle = '#fff'; gctx.fillRect(0, 0, gc.width, gc.height);
        const tmp = gctx.createImageData(cw, chh);
        const mine = (x, y) => { const q = (c.y0 + y) * w + c.x0 + x; return mask[q] && c.ids.has(lab[q]) && (!c.keep || c.keep(c.x0 + x, c.y0 + y)); };
        for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
          const v = mine(x, y) ? 0 : 255, o = (y * cw + x) * 4;
          tmp.data[o] = tmp.data[o + 1] = tmp.data[o + 2] = v; tmp.data[o + 3] = 255;
        }
        const t2 = document.createElement('canvas'); t2.width = cw; t2.height = chh;
        t2.getContext('2d').putImageData(tmp, 0, 0);
        gctx.imageSmoothingQuality = 'high';
        gctx.drawImage(t2, PAD, PAD, cw * scale, chh * scale);
        const gapBefore = k ? c.x0 - clusters[k - 1].x1 - 1 : 0;

        const countHoles = (isInk) => {
          const W2 = cw + 2, H2 = chh + 2, bg = new Uint8Array(W2 * H2);
          for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
            bg[y * W2 + x] = (x > 0 && y > 0 && x <= cw && y <= chh && isInk(x - 1, y - 1)) ? 0 : 1;
          }
          let holes = 0;
          const seen = new Uint8Array(W2 * H2);
          for (let s0 = 0; s0 < W2 * H2; s0++) {
            if (!bg[s0] || seen[s0]) continue;
            let n = 0, edge = false; const st = [s0]; seen[s0] = 1;
            while (st.length) {
              const q = st.pop(), qx = q % W2, qy = (q / W2) | 0; n++;
              if (qx === 0 || qy === 0 || qx === W2 - 1 || qy === H2 - 1) edge = true;
              for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const nx = qx + dx, ny = qy + dy;
                if (nx < 0 || ny < 0 || nx >= W2 || ny >= H2) continue;
                const r2 = ny * W2 + nx;
                if (bg[r2] && !seen[r2]) { seen[r2] = 1; st.push(r2); }
              }
            }
            if (!edge && n >= Math.max(2, cw * chh * 0.02)) holes++;
          }
          return holes;
        };
        const lumAt = (x, y) => { const i = ((by0 + c.y0 + y) * W + x0 + c.x0 + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
        const holes = countHoles(mine);
        const solidHoles = countHoles((x, y) => mine(x, y) && lumAt(x, y) > 170);
        const rowHasInk = (y) => { for (let x = 0; x < cw; x++) if (mine(x, y)) return true; return false; };
        let dotted = false;
        if (!c.sub && chh >= capH * 0.6 && c.y1 <= base + capH * 0.12) {
          let r = 0;
          while (r < chh && rowHasInk(r)) r++;
          if (r > 0 && r <= capH * 0.35) {
            let r2 = r;
            while (r2 < chh && !rowHasInk(r2)) r2++;
            dotted = r2 < chh && chh - r2 >= capH * 0.45;
          }
        }
        const longestRun = (x) => { let bRun = 0, run = 0; for (let y = 0; y < chh; y++) { if (mine(x, y)) bRun = Math.max(bRun, ++run); else run = 0; } return bRun; };
        const stemAt = (x) => longestRun(x) >= capH * 0.97;
        let leftStem = false, rightStem = false;
        for (let x = 0; x < cw; x++) {
          if (x < cw * 0.4 && stemAt(x)) leftStem = true;
          if (x >= cw * 0.65 && stemAt(x)) rightStem = true;
        }
        const roundStem = !c.sub && !dotted && cw > capH * 0.9 && cw <= capH * 1.6 && chh <= capH * 1.12 && rightStem && !leftStem;
        return {
          dotted, roundStem, onBase: c.y1 >= base - capH * 0.08, xTop: c.y0 - capTop < capH * 0.4,
          holes, solidHoles, bracketTall: chh > capH * 1.08, canvas: gc, sub: c.sub,
          wide: c.sub ? cw > chh * 0.85 : cw > capH * 1.25, tall: (c.y0 - capTop) < capH * 0.18,
          desc: c.y1 > base + capH * 0.15, narrow: cw < capH * 0.45, small: chh < capH * 0.72,
          spaceBefore: gapBefore > capH * 0.3
        };
      });

      const f = Math.max(2, Math.round(110 / capH));
      const P = 20, outH = Math.round(capH * 1.5);
      const subScale = (c) => (capH * 0.95) / (c.y1 - c.y0 + 1);
      let totalW = P;
      clusters.forEach((c, k) => {
        const gap = k ? Math.max(0, c.x0 - clusters[k - 1].x1 - 1) : 0;
        totalW += gap + (c.sub ? (c.x1 - c.x0 + 1) * subScale(c) + 2 : c.x1 - c.x0 + 1);
      });
      totalW += P;
      const src = document.createElement('canvas'); src.width = w; src.height = h;
      const sctx = src.getContext('2d');
      const img2 = sctx.createImageData(w, h);
      for (let i = 0; i < w * h; i++) { const v = mask[i] ? 0 : 255; img2.data[i * 4] = img2.data[i * 4 + 1] = img2.data[i * 4 + 2] = v; img2.data[i * 4 + 3] = 255; }
      sctx.putImageData(img2, 0, 0);
      const out = document.createElement('canvas');
      out.width = Math.round(totalW * f); out.height = Math.round((outH + 2 * P) * f);
      const octx = out.getContext('2d');
      octx.fillStyle = '#fff'; octx.fillRect(0, 0, out.width, out.height);
      octx.imageSmoothingQuality = 'high';
      const baseY = P + Math.round(capH * 1.2);
      let cx = P;
      clusters.forEach((c, k) => {
        const gap = k ? Math.max(0, c.x0 - clusters[k - 1].x1 - 1) : 0;
        cx += gap + (c.sub ? 2 : 0);
        const cw = c.x1 - c.x0 + 1, chh = c.y1 - c.y0 + 1;
        const sc2 = c.sub ? subScale(c) : 1;
        const dw = cw * sc2, dh = chh * sc2;
        const dy = c.sub ? baseY - dh : baseY - (base - c.y0 + 1);
        octx.drawImage(src, c.x0, c.y0, cw, chh, cx * f, dy * f, dw * f, dh * f);
        cx += dw;
      });
      return { canvas: out, glyphs, capH };
    };

    const hasArrow = ax1 >= ax0;
    const leftX1 = Math.max(tx0, ax0 - 2), rightX0 = Math.min(tx1, ax1 + 2);
    const sideHasText = (x0, x1) => { for (let x = x0; x <= x1; x++) if (colText[x] > 0) return true; return false; };
    let leftN = hasArrow && ax0 - tx0 > 4 && sideHasText(tx0, leftX1) ? normalized(tx0, leftX1) : null;
    let rightN = hasArrow && tx1 - ax1 > 4 && sideHasText(rightX0, tx1) ? normalized(rightX0, tx1) : null;
    if (leftN && rightN && Math.abs(leftN.capH - rightN.capH) > Math.min(leftN.capH, rightN.capH) * 0.1) {
      const ref = Math.min(leftN.capH, rightN.capH);
      if (leftN.capH > ref) leftN = normalized(tx0, leftX1, ty0, ty1, ref) || leftN;
      else rightN = normalized(rightX0, tx1, ty0, ty1, ref) || rightN;
    }
    for (const b of extraBands) {
      const p2 = Math.max(2, Math.round((b.y1 - b.y0) * 0.25));
      const by0 = Math.max(0, b.y0 - p2), by1 = Math.min(H - 1, b.y1 + p2);
      let bx0 = W, bx1 = -1;
      for (let y = by0; y <= by1; y++) for (let x = xA; x < xB; x++) {
        const i = (y * W + x) * 4;
        if (isTextPx(d[i], d[i + 1], d[i + 2])) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; }
      }
      if (bx1 < 0) continue;
      const ref = (leftN || rightN || {}).capH || 0;
      const n = normalized(Math.max(0, bx0 - 2), Math.min(W - 1, bx1 + 2), by0, by1, ref);
      if (!n || !n.glyphs.length) continue;
      n.glyphs[0].spaceBefore = true;
      if (b.y0 < best.y0) leftN = leftN ? { ...leftN, canvas: joinCanvases(n.canvas, leftN.canvas), glyphs: [...n.glyphs, ...leftN.glyphs] } : n;
      else rightN = rightN ? { ...rightN, canvas: joinCanvases(rightN.canvas, n.canvas), glyphs: [...rightN.glyphs, ...n.glyphs] } : n;
    }
    return {
      ok: true,
      hasArrow,
      whole: crop(tx0, tx1),
      left: hasArrow ? crop(tx0, leftX1) : null,
      right: hasArrow ? crop(rightX0, tx1) : null,
      leftN,
      rightN
    };
  }

  const WL = 'ABCDEFGHIKLMNOPRSTUVWXYZabcdefghiklmnoprstuy0123456789+()[]';
  const MAIN_WL = 'ABCDEFGHIKLMNOPRSTUVWXYZabcdefghiklmnoprstuy+()[]';
  const XHEIGHT = new Set('acemnorsuvwxz'.split(''));
  const DIGIT_FIX = { O: '0', o: '0', D: '0', Q: '0', I: '1', l: '1', i: '1', '|': '1', Z: '2', z: '2', S: '5', s: '5', B: '8', G: '6', b: '6', g: '9', q: '9', T: '7' };
  const LETTER_FIX = { 0: 'O', 1: 'l', 5: 'S', 8: 'B', 6: 'G', 2: 'Z', 9: 'g', 4: 'A' };
  const DIGIT_LOOPS = { 0: 1, 1: 0, 2: 0, 3: 0, 4: 1, 5: 0, 6: 1, 7: 0, 8: 2, 9: 1 };

  function smallCopy(src, sc, pad) {
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * sc) + 2 * pad; c.height = Math.round(src.height * sc) + 2 * pad;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, pad, pad, src.width * sc, src.height * sc);
    return c;
  }

  function splitAtThinnest(src) {
    const W = src.width, H = src.height, d = src.getContext('2d').getImageData(0, 0, W, H).data;
    const col = new Array(W).fill(0);
    let x0 = W, x1 = -1;
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) if (d[(y * W + x) * 4] < 128) col[x]++;
      if (col[x]) { if (x < x0) x0 = x; x1 = x; }
    }
    if (x1 - x0 < 8) return null;
    let cut = -1;
    for (let x = Math.round(x0 + (x1 - x0) * 0.3); x <= Math.round(x0 + (x1 - x0) * 0.7); x++) if (cut < 0 || col[x] < col[cut]) cut = x;
    const bg = new Uint8Array(W * H), st = [];
    const ink = (q) => d[q * 4] < 128;
    for (let x = 0; x < W; x++) for (const y of [0, H - 1]) { const q = y * W + x; if (!ink(q) && !bg[q]) { bg[q] = 1; st.push(q); } }
    for (let y = 0; y < H; y++) for (const x of [0, W - 1]) { const q = y * W + x; if (!ink(q) && !bg[q]) { bg[q] = 1; st.push(q); } }
    while (st.length) {
      const q = st.pop(), qx = q % W, qy = (q / W) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = qx + dx, ny = qy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const r = ny * W + nx;
        if (!ink(r) && !bg[r]) { bg[r] = 1; st.push(r); }
      }
    }
    const minA = Math.max(4, (x1 - x0 + 1) * H * 0.01);
    for (let q = 0; q < W * H; q++) {
      if (ink(q) || bg[q]) continue;
      let lx0 = W, lx1 = -1, n = 0;
      bg[q] = 2; st.push(q);
      while (st.length) {
        const p = st.pop(), px = p % W, py = (p / W) | 0; n++;
        if (px < lx0) lx0 = px; if (px > lx1) lx1 = px;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = px + dx, ny = py + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const r = ny * W + nx;
          if (!ink(r) && !bg[r]) { bg[r] = 2; st.push(r); }
        }
      }
      if (n >= minA && lx0 < cut && lx1 > cut) return 'one';
    }
    const piece = (a, b) => {
      const pad = 18, c = document.createElement('canvas');
      c.width = b - a + 1 + 2 * pad; c.height = H;
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.drawImage(src, a, 0, b - a + 1, H, pad, 0, b - a + 1, H);
      return c;
    };
    return [piece(x0, cut), piece(cut + 1, x1)];
  }

  function loopsOf(canvas) {
    const W = canvas.width, H = canvas.height, d = canvas.getContext('2d').getImageData(0, 0, W, H).data;
    const ink = new Uint8Array(W * H);
    let y0 = H, y1 = -1, x0 = W, x1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4] < 128) {
      ink[y * W + x] = 1; if (y < y0) y0 = y; if (y > y1) y1 = y; if (x < x0) x0 = x; if (x > x1) x1 = x;
    }
    if (y1 < 0) return [];
    const seen = new Uint8Array(W * H), loops = [], minA = Math.max(4, (x1 - x0 + 1) * (y1 - y0 + 1) * 0.015);
    for (let s0 = 0; s0 < W * H; s0++) {
      if (ink[s0] || seen[s0]) continue;
      const st = [s0]; seen[s0] = 1; let n = 0, sy = 0, edge = false;
      while (st.length) {
        const q = st.pop(), qx = q % W, qy = (q / W) | 0; n++; sy += qy;
        if (qx === 0 || qy === 0 || qx === W - 1 || qy === H - 1) edge = true;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = qx + dx, ny = qy + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const r = ny * W + nx;
          if (!ink[r] && !seen[r]) { seen[r] = 1; st.push(r); }
        }
      }
      if (!edge && n >= minA) loops.push({ cy: (sy / n - y0) / Math.max(1, y1 - y0), area: n });
    }
    const big = Math.max(0, ...loops.map((l) => l.area));
    return loops.filter((l) => l.area >= big * 0.35);
  }

  function fixDigitByLoops(t, loops, solidLoops = null) {
    if (!/^[0-9]$/.test(t)) return t;
    if (solidLoops != null && solidLoops >= 2) return '8';
    const n = loops.length;
    if (n >= 2) return solidLoops === null || solidLoops >= 2 ? '8' : t;
    if (t === '8' && n === 1 && solidLoops === 0) return '3';
    if (n === 1 && solidLoops === 0) return t;
    if (n === 1) {
      const cy = loops[0].cy;
      if (t === '4' && cy < 0.62) return '4';
      if (cy > 0.55) return '6';
      if (cy < 0.42) return '9';
      return DIGIT_LOOPS[t] === 1 ? t : '0';
    }
    return t;
  }

  async function ocrGlyph(worker, g) {
    if (g.wide && g.sub) {
      const halves = splitAtThinnest(g.canvas);
      if (halves === 'one') return ocrGlyph(worker, { ...g, wide: false });
      if (halves) {
        let t = '';
        for (const h of halves) t += (await ocrGlyph(worker, { ...g, canvas: h, wide: false, solidHoles: null })).replace(/[^0-9]/g, '');
        if (t.length === 2) return t;
      }
      await worker.setParameters({ tessedit_char_whitelist: '0123456789', tessedit_pageseg_mode: '6', user_defined_dpi: '300' });
      const { data } = await worker.recognize(g.canvas);
      return String(data.text || '').replace(/[^0-9]/g, '');
    }
    if (g.wide || g.roundStem) {
      await worker.setParameters({ tessedit_char_whitelist: g.sub ? '0123456789' : MAIN_WL, tessedit_pageseg_mode: '8', user_defined_dpi: '300' });
      const { data } = await worker.recognize(g.canvas);
      return String(data.text || '').replace(/\s+/g, '');
    }
    if (!g.sub) {
      const c = smallCopy(g.canvas, 0.35, 20);
      await worker.setParameters({ tessedit_char_whitelist: MAIN_WL + '0123456789', tessedit_pageseg_mode: '10', user_defined_dpi: '300' });
      const { data } = await worker.recognize(c);
      const t = String(data.text || '').replace(/\s+/g, '');
      if (t.length === 1) return t;
    }
    for (const psm of ['10', '8', '13', '7']) {
      await worker.setParameters({ tessedit_char_whitelist: g.sub ? '0123456789' : MAIN_WL + '0123456789', tessedit_pageseg_mode: psm, user_defined_dpi: '300' });
      const { data } = await worker.recognize(g.canvas);
      const t = String(data.text || '').replace(/\s+/g, '');
      if (t) return g.sub ? fixDigitByLoops(t.slice(0, 1), loopsOf(g.canvas), g.solidHoles ?? null) : t.slice(0, 1);
    }
    return '';
  }

  async function readSideByGlyphs(ensureFn, glyphs) {
    const reads = await Promise.all(glyphs.map(async (g) => ocrGlyph(await ensureFn(), g)));
    let out = '';
    for (let i = 0; i < glyphs.length; i++) {
      const g = glyphs[i];
      let t = reads[i];
      if (g.sub) {
        t = t.split('').map((ch) => DIGIT_FIX[ch] || ch).join('').replace(/[^0-9]/g, '') || '?';
      } else if (g.roundStem) {
        t = /^C[ld]$/.test(t) ? t : 'Cl';
      } else if (g.dotted && !g.wide) {
        t = 'i';
      } else if (!t) {
        t = '?';
      } else if (!g.wide) {
        if (/^[\[(|1I]$/.test(t) && g.narrow && !g.bracketTall && !g.holes) t = 'l';
        else if (/^[\[(COco0QD]$/.test(t) && !g.bracketTall && (t !== 'D' || !g.holes)) t = g.holes ? 'O' : 'C';
        if (/^[lI1|\[]$/.test(t) && !g.tall && !g.desc && g.onBase) t = 'r';
        if (g.desc && !g.tall && g.xTop && /^[0-9sSBbq]$/.test(t)) t = 'g';
        if (/[0-9]/.test(t)) t = LETTER_FIX[t] || t;
        if (/[A-Za-z]/.test(t) && XHEIGHT.has(t.toLowerCase())) t = g.tall ? t.toUpperCase() : t.toLowerCase();
        if (/^[pqyg]$/.test(t) && g.tall && !g.desc) t = t.toUpperCase();
        if (t === '+' || (g.small && !g.tall && /[tTxX]/.test(t))) t = ' + ';
      }
      out += (g.spaceBefore && !/^ /.test(t) && !/ $/.test(out) ? ' ' : '') + t;
    }
    return out.replace(/\s*\+\s*/g, ' + ').replace(/\s+/g, ' ').trim();
  }

  async function ocrLine(worker, canvas, psm) {
    await worker.setParameters({ tessedit_char_whitelist: WL, tessedit_pageseg_mode: psm, user_defined_dpi: '300', preserve_interword_spaces: '0' });
    const { data } = await worker.recognize(canvas);
    return String(data.text || '').replace(/\s+/g, ' ').trim();
  }

  async function readEquationImage(img, onStatus = () => {}) {
    const loc = locateEquation(img);
    if (!loc.ok) return loc;
    const S = window.BombLogic && window.BombLogic.search;
    if (!S || typeof S.ensureOCRWorker !== 'function') {
      return { ok: false, reason: 'OCR engine unavailable — type the equation below.' };
    }
    onStatus('Starting OCR engine…');
    const worker = await S.ensureOCRWorker();
    onStatus('Reading the equation…');

    const subRuns = (n) => (n ? n.glyphs.filter((g, i) => g.sub && !(i && n.glyphs[i - 1].sub)).length : 0);
    const numbers = (side) => (String(side || '').match(/[A-Za-z)\]][0-9?]+/g) || []).length;
    const keepsSubs = (eq) => {
      if (!loc.leftN || !loc.rightN) return true;
      const [l, r] = eq.split('→');
      return numbers(l) >= subRuns(loc.leftN) && numbers(r) >= subRuns(loc.rightN);
    };
    const accept = (c) => readsBalanced(c) && keepsSubs(c);
    const candidates = [], lefts = [], rights = [];

    if (loc.hasArrow && loc.leftN && loc.rightN) {
      const [l, r] = await Promise.all([
        readSideByGlyphs(S.ensureOCRWorker, loc.leftN.glyphs),
        readSideByGlyphs(S.ensureOCRWorker, loc.rightN.glyphs)
      ]);
      lefts.push(fixOcrFormulaSide(l, { keepUnknown: true }));
      rights.push(fixOcrFormulaSide(r, { keepUnknown: true }));
      const L = fixOcrFormulaSide(l), R = fixOcrFormulaSide(r);
      if (L && R) candidates.push(`${L} → ${R}`);
    }
    if (loc.hasArrow && loc.leftN && loc.rightN && !candidates.some((c) => accept(c))) {
      for (const psm of ['7', '8']) {
        const L = fixOcrFormulaSide(await ocrLine(worker, loc.leftN.canvas, psm));
        const R = fixOcrFormulaSide(await ocrLine(worker, loc.rightN.canvas, psm));
        lefts.push(L); rights.push(R);
        if (L && R) candidates.push(`${L} → ${R}`);
        if (accept(`${L} → ${R}`)) break;
      }
    }
    if (loc.hasArrow && !candidates.some((c) => accept(c))) {
      for (const psm of ['7', '6']) {
        const L = fixOcrFormulaSide(await ocrLine(worker, loc.left, psm));
        const R = fixOcrFormulaSide(await ocrLine(worker, loc.right, psm));
        lefts.push(L); rights.push(R);
        if (L && R) candidates.push(`${L} → ${R}`);
        const eq = candidates[candidates.length - 1];
        if (eq && accept(eq)) break;
      }
    }
    let repaired = 0;
    if (!candidates.some((c) => accept(c))) {
      const fixed = repairEquation(lefts, rights, 2, keepsSubs);
      if (fixed) { candidates.unshift(fixed.equation); repaired = fixed.edits; }
    }
    if (!candidates.some((c) => accept(c))) {
      const whole = await ocrLine(worker, loc.whole, '7');
      candidates.push(whole.replace(/\s*[-—–=]+\s*/, ' → '));
    }
    const good = candidates.find((c) => accept(c));
    const doubtful = !good && candidates.find((c) => readsBalanced(c));
    return {
      ok: true,
      equation: good || doubtful || candidates[0] || '',
      parsed: Boolean(good),
      doubtful: Boolean(doubtful),
      repaired: good && good === candidates[0] ? repaired : 0
    };
  }

  window.BalanceSolver = {
    ELEMENTS,
    RARE_ELEMENTS,
    SAMPLE_EQUATION,
    normalizeEquation,
    parseFormula,
    splitEquation,
    balanceEquation,
    fixOcrFormulaSide,
    readsBalanced,
    repairEquation
  };

  if (typeof document === 'undefined' || !window.ModuleKit) return;

  const K = window.ModuleKit;
  const { $, esc } = K;
  const state = { equation: '', status: { text: '', ok: null }, busy: false, thumb: '' };

  function injectStyles() {
    K.injectBase();
    if ($('balanceStyles')) return;
    const style = document.createElement('style');
    style.id = 'balanceStyles';
    style.textContent = `
      .bal-input-row { display: flex; gap: 8px; align-items: center; }
      .bal-input { flex: 1; min-width: 0; font-family: var(--font-mono, monospace); font-size: 14px; font-weight: 700; padding: 8px 10px; }
      .bal-input.bad { border-color: var(--red, #ff6b63) !important; }
      .bal-equation { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: center; gap: 10px; font-family: Georgia, serif; font-size: 24px; font-weight: 700; color: var(--text-strong, #fff); padding: 14px 16px; border-radius: 12px; background: var(--bg-surface, #0e1119); border: 1px solid var(--border, #232938); margin-bottom: 14px; }
      .bal-term { display: inline-flex; align-items: baseline; gap: 4px; }
      .bal-coef { font-family: var(--font-mono, monospace); font-size: 19px; font-weight: 800; color: #080914; background: var(--accent, #f5c542); border-radius: 6px; padding: 0 7px; }
      .bal-formula sub { font-size: 65%; }
      .bal-op { color: var(--text-dim, #9aa6be); }
      .bal-arrow { color: var(--accent-bright, #ffd875); }
      .bal-coefs { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
      .bal-coef-pill { padding: 4px 11px; border-radius: 8px; background: var(--accent, #f5c542); color: #080914; font-family: var(--font-mono, monospace); font-weight: 900; font-size: 22px; }
    `;
    document.head.appendChild(style);
  }

  function formatFormulaHtml(text) {
    let out = '';
    const re = /(\d+)/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) out += esc(text.slice(last, m.index));
      const leading = m.index === 0 || text[m.index - 1] === '.';
      out += leading ? esc(m[1]) : `<sub>${esc(m[1])}</sub>`;
      last = m.index + m[1].length;
    }
    if (last < text.length) out += esc(text.slice(last));
    return `<span class="bal-formula">${out}</span>`;
  }

  function renderUI() {
    const section = $('balanceSection');
    if (!section) return;
    section.innerHTML = `
      <div class="mk-shell">
        <div class="mk-head">
          <div class="mk-title"><span>⚖️</span> Balance Solver <span class="mk-pill">Stoichiometry · OCR</span></div>
          <div class="mk-actions">
            <button class="mk-btn" type="button" data-act="clear">Clear</button>
            <button class="mk-btn gold" type="button" data-act="sample">⚡ Sample</button>
          </div>
        </div>
        <div class="mk-layout">
          <div>
            <div class="mk-card">
              <div class="mk-card-title">Equation Screenshot</div>
              <input type="file" id="balanceFileInput" accept="image/*" style="display:none;">
              <div id="balanceDropzone" class="mk-dropzone">
                <div class="mk-drop-icon">⚖️ KNO₃ → KNO₂ + O₂</div>
                <div class="mk-drop-title">Click, drop or <kbd>Ctrl+V</kbd> the Balance screenshot</div>
                <div class="mk-drop-sub">Reads formulas &amp; subscripts automatically, or type below</div>
              </div>
              <div id="balanceThumb" style="margin-bottom:8px;"></div>
              <div id="balanceStatus"></div>
              <label class="mk-label" for="balanceEqInput">Equation (use plain digits for subscripts):</label>
              <div class="bal-input-row" style="margin-top:6px;">
                <input id="balanceEqInput" type="text" class="mk-input bal-input" value="${esc(state.equation)}" placeholder="KNO3 -> KNO2 + O2" spellcheck="false" autocomplete="off">
                <button type="button" class="mk-btn" data-act="ins" data-val="→" title="Insert arrow">→</button>
                <button type="button" class="mk-btn" data-act="ins" data-val="+" title="Insert plus">+</button>
              </div>
            </div>
          </div>
          <div>
            <div class="mk-banner">
              <div class="mk-banner-row">
                <div>
                  <div class="mk-banner-lbl">Coefficients (Left → Right)</div>
                  <div id="balanceAnswer" class="mk-answer"></div>
                  <div id="balanceStats" class="mk-stats"></div>
                </div>
                <button id="balanceCopyBtn" class="mk-btn gold" type="button" data-act="copy">📋 Copy</button>
              </div>
            </div>
            <div id="balanceCopyList" style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:14px;"></div>
            <details class="mk-details" open>
              <summary>Balanced Equation &amp; Element Check</summary>
              <div id="balanceWorking"></div>
            </details>
          </div>
        </div>
      </div>
    `;
    K.wirePictures({
      sectionId: 'balanceSection',
      dropzoneId: 'balanceDropzone',
      inputId: 'balanceFileInput',
      onPictures: handlePictures
    });
    $('balanceEqInput').addEventListener('input', (e) => {
      state.equation = e.target.value;
      update();
    });
    section.addEventListener('click', onClick);
    update();
  }

  function updateStatusOnly() {
    const st = $('balanceStatus');
    if (!st) return;
    st.innerHTML = state.status.text
      ? `<div class="mk-status ${state.status.ok === false ? 'bad' : state.status.ok ? 'ok' : ''}">${esc(state.status.text)}</div>`
      : '';
  }

  async function handlePictures(items) {
    const item = items && items[0];
    if (!item || !item.img) return;
    state.thumb = item.uri || '';
    if (state.busy) return;
    state.busy = true;
    state.status = { text: 'Reading equation…', ok: null };
    update();
    try {
      const r = await readEquationImage(item.img, (msg) => {
        state.status = { text: msg, ok: null };
        updateStatusOnly();
      });
      if (!r.ok) {
        state.status = { text: `⚠ ${r.reason}`, ok: false };
      } else {
        state.equation = r.equation;
        const eqEl = $('balanceEqInput');
        if (eqEl) eqEl.value = state.equation;
        state.status = r.parsed
          ? { text: `✓ Read: ${r.equation}${r.repaired ? ` (repaired ${r.repaired} unclear char${r.repaired > 1 ? 's' : ''})` : ''} — verify against image.`, ok: true }
          : r.doubtful
            ? { text: `⚠ Read "${r.equation}" — balances, but check subscripts/elements against the screenshot.`, ok: false }
            : { text: `⚠ Read "${r.equation}" — edit the formula text below to balance.`, ok: false };
      }
    } catch (e) {
      state.status = { text: `⚠ ${e.message} — type the equation below.`, ok: false };
    } finally {
      state.busy = false;
      update();
    }
  }

  function update() {
    updateStatusOnly();
    const thumbEl = $('balanceThumb');
    if (thumbEl) {
      thumbEl.innerHTML = state.thumb
        ? `<div class="mk-chip"><img src="${state.thumb}" alt="balance" class="mk-thumb"><span>Equation image</span><button type="button" class="mk-x" data-act="clear-thumb" aria-label="Clear">✕</button></div>`
        : '';
    }

    const eq = state.equation.trim();
    const res = eq ? balanceEquation(eq) : null;
    const eqInput = $('balanceEqInput');
    if (eqInput) eqInput.classList.toggle('bad', Boolean(res && !res.ok));

    const answer = res && res.ok ? res.answer : '';
    const ansEl = $('balanceAnswer');
    const statsEl = $('balanceStats');
    const copyBtn = $('balanceCopyBtn');
    const copyList = $('balanceCopyList');
    const workEl = $('balanceWorking');

    if (ansEl) {
      if (answer) {
        ansEl.innerHTML = `<div class="bal-coefs">${res.coefficients.map((c) => `<span class="bal-coef-pill">${c}</span>`).join('')}</div>`;
      } else if (state.busy) {
        ansEl.innerHTML = `<span class="ph">📷 READING…</span>`;
      } else if (!eq) {
        ansEl.innerHTML = `<span class="ph">PASTE THE BALANCE SCREENSHOT</span>`;
      } else {
        ansEl.innerHTML = `<span class="ph">${esc((res && res.error ? res.error : '— — —').toUpperCase())}</span>`;
      }
    }
    if (statsEl) {
      statsEl.textContent = res && res.ok
        ? `${res.species.length} SPECIES · ${res.elements.length} ELEMENTS${res.ambiguous ? ' · ⚠ MULTIPLE SOLUTIONS' : ''}`
        : 'LEFT → RIGHT, INCLUDING 1';
    }
    if (copyBtn) copyBtn.dataset.copy = answer;

    if (copyList) {
      if (answer) {
        copyList.innerHTML = [
          `<button type="button" class="mk-btn small gold" data-act="copy-val" data-val="${esc(answer)}">📋 Copy Coefficients (${esc(answer)})</button>`,
          `<button type="button" class="mk-btn small" data-act="copy-val" data-val="${esc(res.balanced)}">Balanced (${esc(res.balanced)})</button>`
        ].join('');
      } else {
        copyList.innerHTML = '';
      }
    }

    if (workEl) {
      if (!res) {
        workEl.innerHTML = `<div class="mk-dim">Paste a Balance screenshot or type e.g. <code>KNO3 -> KNO2 + O2</code>.</div>`;
      } else if (!res.ok) {
        workEl.innerHTML = `<div class="mk-warn">⚠ ${esc(res.error)}</div>`;
      } else {
        const sideHtml = (sideCode) => res.species
          .map((s, i) => ({ s, i }))
          .filter((x) => x.s.side === sideCode)
          .map(({ s, i }, idx) => `${idx > 0 ? '<span class="bal-op">+</span>' : ''}<span class="bal-term"><span class="bal-coef">${res.coefficients[i]}</span>${formatFormulaHtml(s.formula)}</span>`)
          .join('');
        workEl.innerHTML = `
          <div class="bal-equation">${sideHtml('L')}<span class="bal-arrow">⟶</span>${sideHtml('R')}</div>
          <div class="mk-table-wrap">
            <table class="mk-table">
              <thead><tr><th>Element</th><th>Reactants</th><th>Products</th><th>Match</th></tr></thead>
              <tbody>
                ${res.tallies.map((t) => `<tr><td><b>${esc(t.el)}</b></td><td>${t.left}</td><td>${t.right}</td><td style="color:${t.left === t.right ? 'var(--green)' : 'var(--red)'};">${t.left === t.right ? '✓' : '✗'}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
          ${res.ambiguous ? '<div class="mk-warn" style="margin-top:10px;">Multiple independent solutions exist; showing simplest positive combination.</div>' : ''}
        `;
      }
    }
  }

  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'clear') {
      state.equation = '';
      state.status = { text: '', ok: null };
      state.thumb = '';
      if ($('balanceEqInput')) $('balanceEqInput').value = '';
      update();
    } else if (act === 'sample') {
      state.equation = SAMPLE_EQUATION;
      state.status = { text: '', ok: null };
      if ($('balanceEqInput')) $('balanceEqInput').value = SAMPLE_EQUATION;
      update();
    } else if (act === 'clear-thumb') {
      state.thumb = '';
      update();
    } else if (act === 'ins') {
      const val = btn.dataset.val || '';
      state.equation = state.equation ? `${state.equation.replace(/\s+$/, '')} ${val} ` : `${val} `;
      if ($('balanceEqInput')) { $('balanceEqInput').value = state.equation; $('balanceEqInput').focus(); }
      update();
    } else if (act === 'copy') {
      const val = btn.dataset.copy || '';
      if (val) K.copyText(val, btn, '📋 Copy');
    } else if (act === 'copy-val') {
      const val = btn.dataset.val || '';
      if (val) K.copyText(val, btn);
    }
  }

  window.initBalanceModule = function () {
    injectStyles();
    renderUI();
    try { window.BombLogic?.search?.preWarmOCR?.(); } catch {}
  };
})();
