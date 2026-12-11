/**
 * State Manager, Persistence, Undo/Redo, Notes & Toast Notifications for Bomb 2.0
 */
(function () {
  'use strict';

  const PREFS_KEY = 'ktane_ui_prefs_v2';
  let IS_EMBED = false;
  let INST_ID = '';
  try {
    const sp = new URLSearchParams(window.location?.search || '');
    IS_EMBED = sp.get('embed') === '1';
    INST_ID = IS_EMBED ? (sp.get('inst') || '').replace(/[^a-zA-Z0-9_-]/g, '') : '';
  } catch {}
  const INPUTS_KEY = INST_ID ? `ktane_module_inputs_v2__${INST_ID}` : 'ktane_module_inputs_v2';
  const MAX_HISTORY = 30;

  const DEFAULT_PREFS = {
    theme: 'dark',
    density: 'comfortable',
    zen: false,
    sidebarCollapsed: false,
    mode: 'single', // 'single' (Mode A) | 'workspace' (Mode B)
    activeSection: 'solverSection',
    workspacePanels: ['solverSection'],
    extraInstances: [],
    collapsedPanels: {},
    favorites: ['wiresSection', 'buttonSection', 'whosSection', 'knobsSection', 'morseSection'],
    recents: ['solverSection'],
    shortcuts: {
      commandPalette: 'ctrl+k',
      toggleMode: 'ctrl+m',
      toggleSidebar: 'ctrl+b',
      toggleNotes: 'ctrl+.',
      toggleTheme: 'alt+t',
      toggleZen: 'alt+z'
    },
    notes: {
      personal: '',
      edgework: { batteries: '', parallel: 'unknown', indicators: '' }
    }
  };

  function lsGetJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function lsSetJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) { /* ignore quota / private mode */ }
  }

  let prefs = mergeDeep(structuredCloneFallback(DEFAULT_PREFS), lsGetJson(PREFS_KEY, {}));
  let savedInputs = lsGetJson(INPUTS_KEY, {});
  const undoStacks = new Map(); // sectionId -> { past: [], future: [], lastSnap: null }
  let isApplyingSnapshot = false;

  function structuredCloneFallback(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function mergeDeep(target, source) {
    if (!source || typeof source !== 'object') return target;
    for (const k of Object.keys(source)) {
      if (source[k] && typeof source[k] === 'object' && !Array.isArray(source[k])) {
        if (!target[k] || typeof target[k] !== 'object') target[k] = {};
        mergeDeep(target[k], source[k]);
      } else if (source[k] !== undefined) {
        target[k] = source[k];
      }
    }
    return target;
  }

  function savePrefs() {
    if (IS_EMBED) return;
    lsSetJson(PREFS_KEY, prefs);
  }

  // ── Toast Notifications ────────────────────────────────────────
  function ensureToastStack() {
    let stack = document.getElementById('uiToastStack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'uiToastStack';
      stack.className = 'toast-stack';
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    return stack;
  }

  function toast(message, type = 'info', duration = 3200) {
    const stack = ensureToastStack();
    const el = document.createElement('div');
    el.className = `ui-toast ${type}`;
    const icon = type === 'ok' ? '✓' : type === 'err' ? '⚠' : '◈';
    el.innerHTML = `<span>${icon}</span><span></span>`;
    el.lastElementChild.textContent = String(message || '');
    stack.appendChild(el);
    while (stack.children.length > 4) {
      stack.removeChild(stack.firstElementChild);
    }
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = 'opacity 0.18s, transform 0.18s';
      setTimeout(() => el.remove(), 200);
    }, duration);
  }

  // ── Error Boundary Wrapper ─────────────────────────────────────
  function safeCall(label, fn) {
    try {
      return fn();
    } catch (err) {
      console.error(`[Bomb2.0:${label}]`, err);
      toast(`${label} hit an error: ${err?.message || 'Unknown error'}`, 'err', 4500);
      return null;
    }
  }

  // ── Theme, Density, Zen ────────────────────────────────────────
  function applyVisualPrefs() {
    const root = document.documentElement;
    if (IS_EMBED) root.setAttribute('data-embed', '1');
    root.setAttribute('data-theme', prefs.theme === 'light' ? 'light' : 'dark');
    root.setAttribute('data-density', prefs.density === 'compact' ? 'compact' : 'comfortable');
    root.setAttribute('data-zen', (!IS_EMBED && prefs.zen) ? 'true' : 'false');
    root.setAttribute('data-sidebar', (!IS_EMBED && prefs.sidebarCollapsed) ? 'collapsed' : 'open');
    root.setAttribute('data-mode', (!IS_EMBED && prefs.mode === 'workspace') ? 'workspace' : 'single');
  }

  // ── Form Input Persistence & Undo/Redo Snapshots ───────────────
  const SKIP_INPUT_IDS = new Set([
    'serialBarInput',
    'helpFilterInput',
    'sbSearchInput',
    'cmdInput',
    'roomCodeInput',
    'roomNameInput',
    'notesPersonalArea',
    'notesSharedArea',
    'logicRawVarsInput',
    'logicNotepad',
    'logicStageInput-1',
    'logicStageInput-2',
    'logicStageInput-3',
    'logicStageInput-4',
    'logicStageInput-5',
    // Manuals & dictionaries synced by room-client / module-specific storage keys
    'knobsManualInput',
    'wireRulesInput',
    'cirManualText',
    'astroStarText',
    'hmWordText',
    'laundryManual',
    'battleshipText',
    'whosManualRulesArea',
    'searchWordsTextarea',
    'buttonRulesInput',
    'echoPairsInput',
    'simpleWiresManualInput'
  ]);

  function isTrackableInput(el) {
    if (!el || !el.id || SKIP_INPUT_IDS.has(el.id)) return false;
    if (el.readOnly) return false;
    const tag = el.tagName;
    if (tag === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      if (t === 'file' || t === 'button' || t === 'submit' || t === 'reset' || t === 'hidden') return false;
      return true;
    }
    return tag === 'SELECT' || tag === 'TEXTAREA';
  }

  function captureSectionSnapshot(sectionId) {
    const sec = document.getElementById(sectionId);
    if (!sec) return null;
    const snap = {};
    sec.querySelectorAll('input, select, textarea').forEach((el) => {
      if (!isTrackableInput(el)) return;
      if (el.type === 'checkbox' || el.type === 'radio') {
        snap[el.id] = el.checked;
      } else {
        snap[el.id] = el.value;
      }
    });
    return snap;
  }

  function restoreSectionInputs(sectionId, customSnap = null) {
    const sec = document.getElementById(sectionId);
    const snap = customSnap || savedInputs[sectionId];
    if (!sec || !snap) return;
    isApplyingSnapshot = true;
    try {
      for (const [id, val] of Object.entries(snap)) {
        const el = document.getElementById(id);
        if (!el || !isTrackableInput(el)) continue;
        if (el.type === 'checkbox' || el.type === 'radio') {
          if (el.checked !== Boolean(val)) {
            el.checked = Boolean(val);
            el.dispatchEvent(new Event('change', { bubbles: true }));
          }
        } else if (el.value !== String(val)) {
          el.value = String(val);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    } finally {
      isApplyingSnapshot = false;
    }
  }

  let persistTimer = null;
  function scheduleSectionPersist(sectionId, recordUndo = true) {
    if (isApplyingSnapshot || !sectionId) return;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      const snap = captureSectionSnapshot(sectionId);
      if (!snap || !Object.keys(snap).length) return;
      const serialized = JSON.stringify(snap);

      if (recordUndo) {
        let stack = undoStacks.get(sectionId);
        if (!stack) {
          stack = { past: [], future: [], lastSnap: null };
          undoStacks.set(sectionId, stack);
        }
        if (stack.lastSnap && stack.lastSnap !== serialized) {
          stack.past.push(JSON.parse(stack.lastSnap));
          if (stack.past.length > MAX_HISTORY) stack.past.shift();
          stack.future.length = 0;
        }
        stack.lastSnap = serialized;
      }

      savedInputs[sectionId] = snap;
      lsSetJson(INPUTS_KEY, savedInputs);
    }, 180);
  }

  function seedSectionUndoBaseline(sectionId) {
    const snap = captureSectionSnapshot(sectionId);
    if (!snap) return;
    if (!undoStacks.has(sectionId)) {
      undoStacks.set(sectionId, { past: [], future: [], lastSnap: JSON.stringify(snap) });
    }
  }

  function undo(sectionId) {
    if (sectionId === 'nqueenSection') {
      const nqUndo = document.getElementById('nqUndoBtn');
      if (nqUndo && !nqUndo.disabled) {
        nqUndo.click();
        toast('Undid N-Queen board action', 'info', 1600);
        return true;
      }
    }
    const stack = undoStacks.get(sectionId);
    if (!stack || !stack.past.length) {
      toast('Nothing to undo in this module', 'info', 1800);
      return false;
    }
    const current = captureSectionSnapshot(sectionId);
    if (current) stack.future.push(current);
    const prev = stack.past.pop();
    stack.lastSnap = JSON.stringify(prev);
    restoreSectionInputs(sectionId, prev);
    savedInputs[sectionId] = prev;
    lsSetJson(INPUTS_KEY, savedInputs);
    toast('Undid change', 'info', 1500);
    return true;
  }

  function redo(sectionId) {
    const stack = undoStacks.get(sectionId);
    if (!stack || !stack.future.length) {
      toast('Nothing to redo in this module', 'info', 1800);
      return false;
    }
    const current = captureSectionSnapshot(sectionId);
    if (current) stack.past.push(current);
    const next = stack.future.pop();
    stack.lastSnap = JSON.stringify(next);
    restoreSectionInputs(sectionId, next);
    savedInputs[sectionId] = next;
    lsSetJson(INPUTS_KEY, savedInputs);
    toast('Redid change', 'info', 1500);
    return true;
  }

  function clearSectionSavedInputs(sectionId) {
    delete savedInputs[sectionId];
    lsSetJson(INPUTS_KEY, savedInputs);
    undoStacks.delete(sectionId);
  }

  // Listen to input/change across page sections
  document.addEventListener('input', (e) => {
    const sec = e.target?.closest?.('.page-section');
    if (sec && isTrackableInput(e.target)) {
      scheduleSectionPersist(sec.id, true);
    }
  });
  document.addEventListener('change', (e) => {
    const sec = e.target?.closest?.('.page-section');
    if (sec && isTrackableInput(e.target)) {
      scheduleSectionPersist(sec.id, true);
    }
  });

  // Apply visual preferences immediately on load to prevent FOUC
  applyVisualPrefs();

  window.BombState = {
    isEmbed: IS_EMBED,
    instanceId: INST_ID,
    getPrefs: () => prefs,
    updatePrefs: (patch) => {
      mergeDeep(prefs, patch);
      savePrefs();
      applyVisualPrefs();
    },
    resetPrefs: () => {
      prefs = structuredCloneFallback(DEFAULT_PREFS);
      savePrefs();
      applyVisualPrefs();
    },
    applyVisualPrefs,
    restoreSectionInputs,
    seedSectionUndoBaseline,
    clearSectionSavedInputs,
    undo,
    redo
  };

  window.BombUI = {
    toast,
    safeCall
  };
})();
