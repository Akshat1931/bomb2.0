/**
 * App Shell, Dual Workspace Modes (Single / Continuous), Sidebar,
 * Command Palette (Ctrl+K), Notes & Edgework Drawer, Room & Settings Modals.
 */
(function () {
  'use strict';

  const { CATEGORIES, MODULES, BY_SECTION, fuzzyScore } = window.BombRegistry;
  const S = window.BombState;
  const UI = window.BombUI;

  let sbCategory = 'all';
  let sbQuery = '';
  let navHistory = [];
  let navIndex = -1;
  let cmdResults = [];
  let cmdSelectedIdx = 0;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const IS_EMBED = Boolean(S.isEmbed);
  const EMBED_MOD = (() => {
    try { return IS_EMBED ? (new URLSearchParams(window.location?.search || '').get('mod') || '') : ''; } catch { return ''; }
  })();
  const EMBED_INST = S.instanceId || '';

  function parseInstanceId(id) {
    const m = /^(.+)__(\d+)$/.exec(String(id || ''));
    if (m) return { baseId: m[1], num: Number(m[2]), isExtra: true };
    return { baseId: String(id || ''), num: 1, isExtra: false };
  }

  function isExtraInstance(id) {
    return parseInstanceId(id).isExtra;
  }

  function getModuleMeta(id) {
    return BY_SECTION[parseInstanceId(id).baseId] || null;
  }

  function getInstancesForBase(baseSectionId, prefsObj) {
    const prefs = prefsObj || S.getPrefs();
    const extras = (prefs.extraInstances || [])
      .filter((id) => parseInstanceId(id).baseId === baseSectionId)
      .sort((a, b) => parseInstanceId(a).num - parseInstanceId(b).num);
    if (prefs.mode === 'workspace') {
      const wsSet = new Set(prefs.workspacePanels || []);
      const list = [];
      if (wsSet.has(baseSectionId)) list.push(baseSectionId);
      extras.forEach((id) => { if (wsSet.has(id)) list.push(id); });
      return list;
    }
    if (extras.length) return [baseSectionId, ...extras];
    return [];
  }

  function getInstanceTitle(id, short = false) {
    const mod = getModuleMeta(id);
    if (!mod) return id;
    const { baseId, num, isExtra } = parseInstanceId(id);
    const baseName = short ? mod.shortName : mod.name;
    const list = getInstancesForBase(baseId);
    if (isExtra || list.length >= 2) return `${baseName} ${num}`;
    return baseName;
  }

  function ensureInstanceSection(instId) {
    const existing = $(instId);
    if (existing) return existing;
    const stage = $('workspaceStage');
    const { baseId, num, isExtra } = parseInstanceId(instId);
    const mod = BY_SECTION[baseId];
    if (!isExtra || !stage || !mod) return null;

    const sec = document.createElement('section');
    sec.id = instId;
    sec.className = 'page-section ws-instance-section';
    sec.dataset.baseSection = baseId;

    const bodyWrap = document.createElement('div');
    bodyWrap.className = 'ws-inst-body';
    const frame = document.createElement('iframe');
    frame.className = 'ws-inst-frame';
    frame.title = `${mod.name} ${num}`;
    frame.setAttribute('loading', 'eager');
    frame.setAttribute('allow', 'clipboard-read; clipboard-write');

    try {
      const u = new URL(window.location.href);
      u.searchParams.set('embed', '1');
      u.searchParams.set('mod', baseId);
      u.searchParams.set('inst', instId);
      u.searchParams.delete('room');
      frame.src = u.pathname + u.search + u.hash;
    } catch {
      frame.src = `?embed=1&mod=${encodeURIComponent(baseId)}&inst=${encodeURIComponent(instId)}`;
    }

    frame.addEventListener('load', () => {
      syncPrefsToFrames();
    });

    bodyWrap.appendChild(frame);
    sec.appendChild(bodyWrap);
    stage.appendChild(sec);
    return sec;
  }

  function syncPrefsToFrames() {
    if (IS_EMBED) return;
    const p = S.getPrefs();
    document.querySelectorAll('.ws-inst-frame').forEach((fr) => {
      try {
        fr.contentWindow?.postMessage({ type: 'ktane-sync-prefs', theme: p.theme, density: p.density }, window.location.origin);
      } catch {}
    });
  }

  // ── Module Lazy Initialization (Data-Driven + Safe Error Boundary) ──
  const initializedSections = new Set();

  function ensureModuleInitialized(sectionId) {
    if (isExtraInstance(sectionId)) {
      ensureInstanceSection(sectionId);
      return;
    }
    const mod = BY_SECTION[sectionId];
    if (!mod) return;
    if (sectionId === 'buttonSection') {
      // button-module re-syncs fields on section open
      if (typeof window.initButtonModule === 'function') {
        UI.safeCall(mod.name, () => window.initButtonModule());
      }
      if (!initializedSections.has(sectionId)) {
        initializedSections.add(sectionId);
        S.restoreSectionInputs(sectionId);
        S.seedSectionUndoBaseline(sectionId);
      }
      return;
    }

    if (initializedSections.has(sectionId)) return;
    initializedSections.add(sectionId);

    if (mod.initFn && typeof window[mod.initFn] === 'function') {
      UI.safeCall(mod.name, () => window[mod.initFn]());
    }

    // Restore persisted input state after module builds its DOM
    setTimeout(() => {
      S.restoreSectionInputs(sectionId);
      S.seedSectionUndoBaseline(sectionId);
      if (window.BombDragDrop) window.BombDragDrop.initAllDropzones();
    }, 20);
  }

  // ── Panel Chrome (Mode B) ──────────────────────────────────────
  function ensurePanelBar(sectionId) {
    const sec = $(sectionId) || ensureInstanceSection(sectionId);
    const mod = getModuleMeta(sectionId);
    if (!sec || !mod) return;

    const titleText = `${mod.icon} ${getInstanceTitle(sectionId, false)}`;
    let bar = sec.querySelector(':scope > .ws-panel-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'ws-panel-bar';
      bar.innerHTML = `
        <div class="ws-panel-title-wrap">
          <span class="ws-panel-cat">${esc(mod.category)}</span>
          <span class="ws-panel-name">${esc(titleText)}</span>
          <span class="ws-paste-badge" title="Ctrl+V pastes into this panel">⚡ PASTE TARGET</span>
        </div>
        <div class="ws-panel-actions">
          ${mod.category !== 'guides' ? '<button type="button" class="ws-icon-btn" data-ws-act="duplicate" title="Open another instance (+)">+</button>' : ''}
          <button type="button" class="ws-icon-btn" data-ws-act="up" title="Move panel up">↑</button>
          <button type="button" class="ws-icon-btn" data-ws-act="down" title="Move panel down">↓</button>
          <button type="button" class="ws-icon-btn" data-ws-act="collapse" title="Collapse / Expand panel">▾</button>
          <button type="button" class="ws-icon-btn" data-ws-act="solo" title="Open in Individual View">⤢</button>
          <button type="button" class="ws-icon-btn danger" data-ws-act="remove" title="Remove from workspace">✕</button>
        </div>`;
      sec.prepend(bar);

      bar.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ws-act]');
        if (!btn) {
          focusSection(sectionId);
          return;
        }
        e.stopPropagation();
        const act = btn.dataset.wsAct;
        if (act === 'duplicate') spawnModuleInstance(parseInstanceId(sectionId).baseId);
        else if (act === 'up') moveWorkspacePanel(sectionId, -1);
        else if (act === 'down') moveWorkspacePanel(sectionId, 1);
        else if (act === 'collapse') togglePanelCollapse(sectionId);
        else if (act === 'solo') {
          setMode('single');
          openModule(sectionId);
        } else if (act === 'remove') {
          if (isExtraInstance(sectionId)) removeModuleInstance(sectionId);
          else removeWorkspacePanel(sectionId);
        }
      });
    } else {
      const nameEl = bar.querySelector('.ws-panel-name');
      if (nameEl) nameEl.textContent = titleText;
    }

    const prefs = S.getPrefs();
    const isCollapsed = Boolean(prefs.collapsedPanels && prefs.collapsedPanels[sectionId]);
    sec.classList.toggle('ws-collapsed', isCollapsed);
    const colBtn = bar.querySelector('[data-ws-act="collapse"]');
    if (colBtn) colBtn.textContent = isCollapsed ? '▸' : '▾';
  }

  // ── Focus Routing (Paste & Keyboard Context) ───────────────────
  function focusSection(sectionId) {
    const sec = $(sectionId);
    if (!sec) return;
    document.querySelectorAll('.page-section').forEach((el) => {
      el.classList.toggle('active', el.id === sectionId);
    });
    S.updatePrefs({ activeSection: sectionId });
    renderSidebar();
    renderQuickStrip();
    renderWorkspaceDock();
    updateHistoryButtons();
  }

  // ── Navigation History ─────────────────────────────────────────
  function recordHistory(sectionId) {
    if (navHistory[navIndex] === sectionId) return;
    navHistory = navHistory.slice(0, navIndex + 1);
    navHistory.push(sectionId);
    if (navHistory.length > 40) navHistory.shift();
    navIndex = navHistory.length - 1;
    updateHistoryButtons();
  }

  function goHistory(delta) {
    const nextIdx = navIndex + delta;
    if (nextIdx < 0 || nextIdx >= navHistory.length) return;
    navIndex = nextIdx;
    const id = navHistory[navIndex];
    if (S.getPrefs().mode === 'workspace') setMode('single');
    openModule(id, { skipHistory: true });
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    const backBtn = $('tbBackBtn');
    const fwdBtn = $('tbFwdBtn');
    if (backBtn) backBtn.disabled = navIndex <= 0;
    if (fwdBtn) fwdBtn.disabled = navIndex >= navHistory.length - 1;
  }

  // ── Open Module & Spawn Multi-Instances ────────────────────────
  function openModule(sectionId, opts = {}) {
    const mod = getModuleMeta(sectionId);
    if (!mod) return;
    const { baseId } = parseInstanceId(sectionId);
    const prefs = S.getPrefs();

    // Update recents by canonical base section
    const recents = [baseId, ...(prefs.recents || []).filter((x) => x !== baseId)].slice(0, 6);
    S.updatePrefs({ recents });

    ensureModuleInitialized(sectionId);

    if (prefs.mode === 'workspace') {
      let panels = [...(prefs.workspacePanels || [])];
      if (panels.includes(sectionId)) {
        if (!opts.silent) {
          UI.toast(`${getInstanceTitle(sectionId)} is already open — jumped to panel`, 'info', 2000);
        }
        if (prefs.collapsedPanels?.[sectionId]) {
          const nextCol = { ...prefs.collapsedPanels };
          delete nextCol[sectionId];
          S.updatePrefs({ collapsedPanels: nextCol });
        }
      } else {
        panels.push(sectionId);
        S.updatePrefs({ workspacePanels: panels });
      }
      renderWorkspacePanels();
      focusSection(sectionId);
      if (!opts.skipScroll) {
        setTimeout(() => {
          $(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 40);
      }
    } else {
      if (!opts.skipHistory) recordHistory(sectionId);
      document.querySelectorAll('.page-section').forEach((el) => {
        el.classList.remove('ws-open', 'ws-collapsed');
        el.style.order = '';
        el.classList.toggle('active', el.id === sectionId);
      });
      S.updatePrefs({ activeSection: sectionId });
      if (!opts.skipScroll) window.scrollTo({ top: 0, behavior: 'instant' });
      renderSidebar();
      renderQuickStrip();
      updateHistoryButtons();
    }

    if (typeof window.__bombSyncSerialFields === 'function') window.__bombSyncSerialFields();
    document.documentElement.removeAttribute('data-sidebar-mobile');
  }

  function spawnModuleInstance(rawSectionId) {
    const { baseId } = parseInstanceId(rawSectionId);
    const mod = BY_SECTION[baseId];
    if (!mod || mod.category === 'guides') return null;

    const prefs = S.getPrefs();
    const wsPanels = [...(prefs.workspacePanels || [])];
    const extras = [...(prefs.extraInstances || [])];

    // In Workspace mode, if base module isn't open yet, open instance 1 first
    if (prefs.mode === 'workspace' && !wsPanels.includes(baseId) && !extras.some((x) => parseInstanceId(x).baseId === baseId)) {
      openModule(baseId, { silent: true });
      return baseId;
    }

    const usedNums = new Set(extras.filter((id) => parseInstanceId(id).baseId === baseId).map((id) => parseInstanceId(id).num));
    let n = 2;
    while (usedNums.has(n)) n++;
    const instId = `${baseId}__${n}`;

    extras.push(instId);
    if (prefs.mode === 'workspace') {
      // Insert right after the last sibling of the same module so instances stay grouped
      let insertAt = wsPanels.length;
      for (let i = wsPanels.length - 1; i >= 0; i--) {
        if (parseInstanceId(wsPanels[i]).baseId === baseId) {
          insertAt = i + 1;
          break;
        }
      }
      wsPanels.splice(insertAt, 0, instId);
      S.updatePrefs({ extraInstances: extras, workspacePanels: wsPanels });
    } else {
      S.updatePrefs({ extraInstances: extras });
    }

    ensureInstanceSection(instId);
    openModule(instId, { silent: true });
    UI.toast(`Opened ${mod.name} ${n}`, 'ok', 2000);
    return instId;
  }

  function removeModuleInstance(instId) {
    const { baseId, isExtra } = parseInstanceId(instId);
    if (!isExtra) {
      removeWorkspacePanel(instId);
      return;
    }
    const prefs = S.getPrefs();
    const extras = (prefs.extraInstances || []).filter((x) => x !== instId);
    const panels = (prefs.workspacePanels || []).filter((x) => x !== instId);
    const collapsed = { ...(prefs.collapsedPanels || {}) };
    delete collapsed[instId];

    S.updatePrefs({ extraInstances: extras, workspacePanels: panels, collapsedPanels: collapsed });

    const el = $(instId);
    if (el) el.remove();
    try {
      localStorage.removeItem(`ktane_module_inputs_v2__${instId}`);
      localStorage.removeItem(`logic_solver_state__${instId}`);
      localStorage.removeItem(`logic_solver_notes__${instId}`);
    } catch {}

    if (prefs.mode === 'workspace') {
      renderWorkspacePanels();
      renderSidebar();
      renderQuickStrip();
    } else {
      const nextTarget = prefs.activeSection === instId
        ? (extras.find((x) => parseInstanceId(x).baseId === baseId) || baseId)
        : prefs.activeSection;
      openModule(nextTarget, { skipScroll: true, silent: true });
    }
  }

  // Compatibility alias for existing inline onclicks / serial-bar hook
  window.showSection = function (id) {
    openModule(id);
  };

  // ── Mode B Panel Operations ────────────────────────────────────
  function renderWorkspacePanels() {
    const prefs = S.getPrefs();
    const panels = prefs.workspacePanels || [];
    const active = prefs.activeSection;

    panels.forEach((id) => {
      if (isExtraInstance(id)) ensureInstanceSection(id);
    });

    document.querySelectorAll('.page-section').forEach((el) => {
      const idx = panels.indexOf(el.id);
      if (idx >= 0) {
        ensureModuleInitialized(el.id);
        ensurePanelBar(el.id);
        el.classList.add('ws-open');
        el.style.order = String(idx);
      } else {
        el.classList.remove('ws-open', 'active', 'ws-collapsed');
        el.style.order = '';
      }
    });

    if (panels.length && !panels.includes(active)) {
      focusSection(panels[0]);
    } else if (panels.length) {
      focusSection(active);
    }

    const emptyEl = $('wsEmptyState');
    if (emptyEl) emptyEl.style.display = panels.length ? 'none' : 'block';
    renderWorkspaceDock();
  }

  function moveWorkspacePanel(sectionId, dir) {
    const prefs = S.getPrefs();
    const panels = [...(prefs.workspacePanels || [])];
    const i = panels.indexOf(sectionId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= panels.length) return;
    [panels[i], panels[j]] = [panels[j], panels[i]];
    S.updatePrefs({ workspacePanels: panels });
    renderWorkspacePanels();
  }

  function togglePanelCollapse(sectionId) {
    const prefs = S.getPrefs();
    const next = { ...(prefs.collapsedPanels || {}) };
    if (next[sectionId]) delete next[sectionId];
    else next[sectionId] = true;
    S.updatePrefs({ collapsedPanels: next });
    ensurePanelBar(sectionId);
  }

  function removeWorkspacePanel(sectionId) {
    const prefs = S.getPrefs();
    const panels = (prefs.workspacePanels || []).filter((x) => x !== sectionId);
    S.updatePrefs({ workspacePanels: panels });
    renderWorkspacePanels();
    renderSidebar();
    renderQuickStrip();
  }

  function collapseAllPanels(collapsed) {
    const prefs = S.getPrefs();
    const next = {};
    if (collapsed) {
      (prefs.workspacePanels || []).forEach((id) => { next[id] = true; });
    }
    S.updatePrefs({ collapsedPanels: next });
    renderWorkspacePanels();
  }

  function clearWorkspacePanels() {
    const panels = S.getPrefs().workspacePanels || [];
    if (!panels.length) return;
    if (!window.confirm(`Close all ${panels.length} open workspace panels? Your entered module inputs remain saved locally.`)) return;
    document.querySelectorAll('.ws-instance-section').forEach((el) => el.remove());
    S.updatePrefs({ workspacePanels: [], collapsedPanels: {}, extraInstances: [] });
    renderWorkspacePanels();
    renderSidebar();
    renderQuickStrip();
    UI.toast('Workspace cleared', 'info');
  }

  function setMode(newMode) {
    const mode = newMode === 'workspace' ? 'workspace' : 'single';
    const prefs = S.getPrefs();
    if (prefs.mode === mode) return;

    if (mode === 'workspace') {
      const panels = [...(prefs.workspacePanels || [])];
      if (prefs.activeSection && !panels.includes(prefs.activeSection)) {
        panels.unshift(prefs.activeSection);
      }
      if (!panels.length) panels.push('solverSection');
      S.updatePrefs({ mode, workspacePanels: panels });
      renderWorkspacePanels();
    } else {
      const target = prefs.activeSection || (prefs.workspacePanels && prefs.workspacePanels[0]) || 'solverSection';
      S.updatePrefs({ mode, activeSection: target });
      openModule(target, { skipScroll: true });
    }
    renderTopbarMode();
    renderSidebar();
    renderQuickStrip();
    UI.toast(mode === 'workspace' ? 'Continuous Workspace View enabled' : 'Individual Module View enabled', 'info', 2000);
  }

  // ── Render Sidebar, Quick Strip, Dock, Topbar ──────────────────
  function renderTopbarMode() {
    const mode = S.getPrefs().mode;
    const singleBtn = $('tbModeSingle');
    const wsBtn = $('tbModeWorkspace');
    if (singleBtn) singleBtn.classList.toggle('on', mode === 'single');
    if (wsBtn) wsBtn.classList.toggle('on', mode === 'workspace');
  }

  function renderWorkspaceDock() {
    const dock = $('wsDockPills');
    if (!dock) return;
    const prefs = S.getPrefs();
    const panels = prefs.workspacePanels || [];
    if (!panels.length) {
      dock.innerHTML = '<span style="font-size:12px; color:var(--text-muted);">No panels open — pick modules from the sidebar or press Ctrl+K</span>';
      return;
    }
    dock.innerHTML = panels.map((id) => {
      const m = getModuleMeta(id);
      if (!m) return '';
      const focused = prefs.activeSection === id;
      const label = getInstanceTitle(id, true);
      return `<div class="ws-dock-chip ${focused ? 'focused' : ''}" data-jump="${id}">
        <span>${m.icon} ${esc(label)}</span>
        <button type="button" data-close="${id}" title="Close panel">✕</button>
      </div>`;
    }).join('');
  }

  function renderQuickStrip() {
    const strip = $('quickStrip');
    if (!strip) return;
    const prefs = S.getPrefs();
    const favs = prefs.favorites || [];
    const openSet = new Set(prefs.workspacePanels || []);
    const active = prefs.activeSection;

    // Show pinned favorites + active/open modules, or popular defaults
    const listIds = new Set([...favs, active, ...(prefs.mode === 'workspace' ? prefs.workspacePanels : [])]);
    if (listIds.size < 8) {
      for (const m of MODULES) {
        if (m.category === 'guides') continue;
        listIds.add(m.sectionId);
        if (listIds.size >= 12) break;
      }
    }

    strip.innerHTML = [...listIds].map((id) => {
      const m = BY_SECTION[id];
      if (!m) return '';
      const isAct = active === id;
      const inWs = prefs.mode === 'workspace' && openSet.has(id);
      return `<button type="button" class="qs-pill ${isAct ? 'active' : ''} ${inWs ? 'in-ws' : ''}" data-section="${id}">${esc(m.shortName)}</button>`;
    }).join('');
  }

  function renderSidebar() {
    const catsEl = $('sbCats');
    const listEl = $('sbList');
    if (!catsEl || !listEl) return;
    const prefs = S.getPrefs();
    const favSet = new Set(prefs.favorites || []);
    const openSet = new Set(prefs.workspacePanels || []);
    const active = prefs.activeSection;

    catsEl.innerHTML = CATEGORIES.map((c) =>
      `<button type="button" class="sb-cat-chip ${sbCategory === c.id ? 'on' : ''}" data-cat="${c.id}">${esc(c.label)}</button>`
    ).join('');

    const q = sbQuery.trim();
    const filtered = MODULES.filter((m) => {
      if (sbCategory !== 'all' && m.category !== sbCategory) return false;
      if (!q) return true;
      return fuzzyScore(m, q) > 0;
    });

    const renderItem = (m, showSub = true) => {
      const instances = getInstancesForBase(m.sectionId, prefs);
      const hasMulti = instances.length >= 2;
      const isActive = active === m.sectionId || (!hasMulti && parseInstanceId(active).baseId === m.sectionId);
      const isOpen = prefs.mode === 'workspace'
        ? (openSet.has(m.sectionId) || instances.length > 0)
        : hasMulti;
      const isFav = favSet.has(m.sectionId);
      const canDup = m.category !== 'guides';

      const mainRow = `<div class="sb-item ${isActive ? 'is-active' : ''} ${isOpen ? 'is-open' : ''}" data-section="${m.sectionId}" title="${esc(m.desc)}">
        <span class="sb-item-icon">${m.icon}</span>
        <span class="sb-item-name">${esc(m.name)}</span>
        ${hasMulti ? `<span class="sb-count-pill" title="${instances.length} instances open">×${instances.length}</span>` : (isOpen ? '<span class="sb-open-dot" title="Open in workspace"></span>' : '')}
        ${canDup ? `<button type="button" class="sb-add-btn" data-add="${m.sectionId}" title="Open another ${esc(m.name)} instance">+</button>` : ''}
        <button type="button" class="sb-pin-btn ${isFav ? 'pinned' : ''}" data-pin="${m.sectionId}" title="${isFav ? 'Unpin' : 'Pin to Favorites'}">★</button>
      </div>`;

      if (!showSub || !hasMulti) return mainRow;

      const subRows = `<div class="sb-sublist">
        ${instances.map((instId) => {
          const isSubAct = active === instId;
          const n = parseInstanceId(instId).num;
          const subLabel = `${m.name} ${n}`;
          return `<div class="sb-subitem ${isSubAct ? 'is-active' : ''}" data-section="${instId}" title="Focus ${esc(subLabel)}">
            <span class="sb-sub-branch">↳</span>
            <span class="sb-sub-name">${esc(subLabel)}</span>
            <span class="sb-sub-dot"></span>
            <button type="button" class="sb-sub-close" data-close-inst="${instId}" title="Close ${esc(subLabel)}">✕</button>
          </div>`;
        }).join('')}
      </div>`;
      return mainRow + subRows;
    };

    let html = '';
    if (!q && sbCategory === 'all') {
      const favMods = (prefs.favorites || []).map((id) => BY_SECTION[id]).filter(Boolean);
      if (favMods.length) {
        html += `<div class="sb-group-lbl"><span>Pinned</span><span>${favMods.length}</span></div>`;
        html += favMods.map((m) => renderItem(m, true)).join('');
      }
      const recentMods = (prefs.recents || [])
        .filter((id) => !favSet.has(id))
        .slice(0, 4)
        .map((id) => BY_SECTION[id])
        .filter(Boolean);
      if (recentMods.length) {
        html += `<div class="sb-group-lbl"><span>Recent</span></div>`;
        html += recentMods.map((m) => renderItem(m, !favSet.has(m.sectionId))).join('');
      }
      html += `<div class="sb-group-lbl"><span>All Modules</span><span>${MODULES.length}</span></div>`;
      html += MODULES.map((m) => renderItem(m, !favSet.has(m.sectionId) && !recentMods.some((r) => r.sectionId === m.sectionId))).join('');
    } else {
      html += `<div class="sb-group-lbl"><span>Matches</span><span>${filtered.length}</span></div>`;
      html += filtered.length
        ? filtered.map((m) => renderItem(m, true)).join('')
        : '<div style="padding:18px 8px; font-size:12px; color:var(--text-muted); text-align:center;">No matching modules</div>';
    }

    listEl.innerHTML = html;
  }

  function toggleFavorite(sectionId) {
    const prefs = S.getPrefs();
    const favs = new Set(prefs.favorites || []);
    if (favs.has(sectionId)) favs.delete(sectionId);
    else favs.add(sectionId);
    S.updatePrefs({ favorites: [...favs] });
    renderSidebar();
    renderQuickStrip();
  }

  // ── Command Palette (Ctrl+K) ───────────────────────────────────
  const QUICK_ACTIONS = [
    { type: 'action', id: 'act-scan', icon: '📷', title: 'Scan Bomb Overview Screenshot', sub: 'Auto-Detect', run: () => openBombScanModal() },
    { type: 'action', id: 'act-theme', icon: '◐', title: 'Toggle Light / Dark Theme', sub: 'Appearance', run: () => toggleTheme() },
    { type: 'action', id: 'act-density', icon: '▤', title: 'Toggle Compact / Comfortable Density', sub: 'Appearance', run: () => toggleDensity() },
    { type: 'action', id: 'act-mode', icon: '⊞', title: 'Switch Single / Continuous Workspace Mode', sub: 'Navigation', run: () => setMode(S.getPrefs().mode === 'workspace' ? 'single' : 'workspace') },
    { type: 'action', id: 'act-notes', icon: '📝', title: 'Open Notes & Edgework Reminders', sub: 'Tools', run: () => toggleNotesDrawer(true) },
    { type: 'action', id: 'act-room', icon: '👥', title: 'Open Multiplayer Room & Shared Manuals', sub: 'Multiplayer', run: () => window.openRoomModal() },
    { type: 'action', id: 'act-zen', icon: '⛶', title: 'Toggle Distraction-Free Mode', sub: 'View', run: () => toggleZen() },
    { type: 'action', id: 'act-clearws', icon: '✕', title: 'Clear All Open Workspace Panels', sub: 'Workspace', run: () => clearWorkspacePanels() }
  ];

  function openCommandPalette() {
    const bd = $('cmdBackdrop');
    const inp = $('cmdInput');
    if (!bd || !inp) return;
    bd.classList.add('open');
    inp.value = '';
    renderCommandList('');
    setTimeout(() => inp.focus(), 20);
  }

  function closeCommandPalette() {
    $('cmdBackdrop')?.classList.remove('open');
  }

  function renderCommandList(query) {
    const q = query.trim();
    const extraItems = (S.getPrefs().extraInstances || [])
      .map((instId) => {
        const mod = getModuleMeta(instId);
        if (!mod) return null;
        const { num } = parseInstanceId(instId);
        const title = `${mod.name} ${num}`;
        const score = q
          ? (title.toLowerCase().includes(q.toLowerCase()) ? 95 : fuzzyScore(mod, q))
          : 5;
        if (score <= 0) return null;
        return {
          type: 'module',
          sectionId: instId,
          icon: mod.icon,
          title,
          sub: `Instance #${num} · ${mod.desc}`,
          tag: `Instance ${num}`,
          _score: score
        };
      })
      .filter(Boolean)
      .sort((a, b) => b._score - a._score);

    const modItems = MODULES
      .map((m) => ({ type: 'module', mod: m, score: fuzzyScore(m, q) }))
      .filter((x) => x.score > 0)
      .map((x) => ({
        type: 'module',
        sectionId: x.mod.sectionId,
        icon: x.mod.icon,
        title: x.mod.name,
        sub: x.mod.desc,
        tag: x.mod.ocr || x.mod.category,
        _score: x.score
      }));

    const actItems = QUICK_ACTIONS
      .filter((a) => !q || a.title.toLowerCase().includes(q.toLowerCase()) || a.sub.toLowerCase().includes(q.toLowerCase()))
      .map((a) => ({ ...a, tag: a.sub, _score: q ? 300 : 1 }));

    if (q) {
      const merged = [...modItems, ...extraItems, ...actItems].sort((a, b) => (b._score || 0) - (a._score || 0));
      cmdResults = merged.slice(0, 14);
    } else {
      cmdResults = [...extraItems, ...modItems.slice(0, 10), ...actItems];
    }
    cmdSelectedIdx = 0;
    paintCommandRows();
  }

  function paintCommandRows() {
    const list = $('cmdList');
    if (!list) return;
    if (!cmdResults.length) {
      list.innerHTML = '<div style="padding:24px; text-align:center; color:var(--text-muted); font-size:13px;">No matching modules or commands</div>';
      return;
    }
    list.innerHTML = cmdResults.map((item, i) => `
      <div class="cmd-row ${i === cmdSelectedIdx ? 'selected' : ''}" data-cmd-idx="${i}">
        <div class="cmd-row-main">
          <span style="font-size:16px;">${item.icon}</span>
          <div>
            <div class="cmd-row-title">${esc(item.title)}</div>
            <div class="cmd-row-sub">${esc(item.sub)}</div>
          </div>
        </div>
        <span class="cmd-row-tag">${esc(item.tag)}</span>
      </div>`).join('');
  }

  function executeCommandItem(item, forceAppend = false) {
    if (!item) return;
    closeCommandPalette();
    if (item.type === 'action') {
      item.run();
    } else if (item.type === 'module') {
      if (forceAppend && S.getPrefs().mode !== 'workspace') {
        setMode('workspace');
      }
      openModule(item.sectionId);
    }
  }

  // ── Preferences Toggles ────────────────────────────────────────
  function toggleTheme() {
    const next = S.getPrefs().theme === 'light' ? 'dark' : 'light';
    S.updatePrefs({ theme: next });
    updatePrefsBadges();
    syncPrefsToFrames();
    UI.toast(`Theme: ${next === 'light' ? 'Light' : 'Dark'}`, 'info', 1600);
  }

  function toggleDensity() {
    const next = S.getPrefs().density === 'compact' ? 'comfortable' : 'compact';
    S.updatePrefs({ density: next });
    updatePrefsBadges();
    syncPrefsToFrames();
    UI.toast(`Density: ${next}`, 'info', 1600);
  }

  function toggleZen() {
    const next = !S.getPrefs().zen;
    S.updatePrefs({ zen: next });
    updatePrefsBadges();
    if (next) UI.toast('Distraction-Free Mode — press Esc or Alt+Z to exit', 'info', 2500);
  }

  function toggleSidebar() {
    if (window.innerWidth <= 960) {
      const cur = document.documentElement.getAttribute('data-sidebar-mobile') === 'open';
      if (cur) document.documentElement.removeAttribute('data-sidebar-mobile');
      else document.documentElement.setAttribute('data-sidebar-mobile', 'open');
      return;
    }
    const next = !S.getPrefs().sidebarCollapsed;
    S.updatePrefs({ sidebarCollapsed: next });
  }

  function updatePrefsBadges() {
    const p = S.getPrefs();
    const tBtn = $('tbThemeBtn');
    if (tBtn) tBtn.textContent = p.theme === 'light' ? '☀ Light' : '☾ Dark';
    const dBtn = $('tbDensityBtn');
    if (dBtn) dBtn.textContent = p.density === 'compact' ? 'Compact' : 'Cozy';
  }

  // ── Notes & Edgework Drawer ────────────────────────────────────
  let activeNotesTab = 'personal';

  function toggleNotesDrawer(forceState) {
    const dr = $('notesDrawer');
    if (!dr) return;
    const next = forceState !== undefined ? forceState : !dr.classList.contains('open');
    dr.classList.toggle('open', next);
    if (next) syncNotesDrawerUI();
  }

  function syncNotesDrawerUI() {
    const p = S.getPrefs();
    const personal = $('notesPersonalArea');
    if (personal && document.activeElement !== personal) {
      personal.value = p.notes?.personal || '';
    }
    const ew = p.notes?.edgework || {};
    const bEl = $('ewBatteries');
    const pEl = $('ewParallel');
    const iEl = $('ewIndicators');
    if (bEl && document.activeElement !== bEl) bEl.value = ew.batteries || '';
    if (pEl && document.activeElement !== pEl) pEl.value = ew.parallel || 'unknown';
    if (iEl && document.activeElement !== iEl) iEl.value = ew.indicators || '';

    const shared = $('notesSharedArea');
    const roomStatus = window.BombRooms?.getStatus();
    if (shared && roomStatus?.room?.state && document.activeElement !== shared) {
      shared.value = roomStatus.room.state.sharedNotes || '';
    }
  }
  window.syncNotesDrawerUI = syncNotesDrawerUI;

  // ── Multiplayer Room Modal ─────────────────────────────────────
  window.openRoomModal = function (prefillCode = '') {
    const bd = $('roomBackdrop');
    if (!bd) return;
    bd.classList.add('open');
    renderRoomModal(prefillCode);
  };

  function closeRoomModal() {
    $('roomBackdrop')?.classList.remove('open');
  }

  function renderRoomModal(prefillCode = '') {
    const body = $('roomModalBody');
    const status = window.BombRooms?.getStatus();
    if (!body || !status) return;

    const pill = $('tbRoomBtn');
    if (pill) {
      if (status.connected && status.room) {
        const dotClass = status.reconnecting ? 'room-badge-warn' : 'room-badge-live';
        pill.className = 'tb-btn live';
        pill.innerHTML = `<span class="${dotClass}"></span> Room ${esc(status.room.code)} (${status.room.participants.length})`;
      } else {
        pill.className = 'tb-btn';
        pill.innerHTML = '👥 Room';
      }
    }

    if (!status.connected || !status.room) {
      const prefill = prefillCode || $('roomJoinCodeInput')?.value || '';
      const savedName = window.BombRooms.getDefaultName?.(prefill) || window.BombRooms.getSavedName() || '';
      body.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:14px;">
          <p style="font-size:13px; color:var(--text-dim); margin:0;">
            Collaborate in real time with teammates on the same bomb. Share your serial number, edgework, dynamic game manuals, and room notes without accounts.
          </p>
          <div>
            <label class="mk-label" for="roomDisplayNameInput">Your Display Name</label>
            <input id="roomDisplayNameInput" type="text" maxlength="24" value="${esc(savedName)}" placeholder="Discord username or nickname"
              style="width:100%; margin-top:5px; padding:9px 12px; background:var(--bg-input); border:1px solid var(--border-strong); color:var(--text-strong); border-radius:8px;">
          </div>
          <div class="room-actions-grid">
            <div class="mk-card" style="margin:0;">
              <div class="mk-card-title" style="margin-bottom:8px;">Create New Room</div>
              <p style="font-size:12px; color:var(--text-dim); margin:0 0 12px;">Generates a 6-character code &amp; shareable invite link.</p>
              <button type="button" id="roomCreateBtn" class="mk-btn gold" style="width:100%; padding:9px;">+ Create Room</button>
            </div>
            <div class="mk-card" style="margin:0;">
              <div class="mk-card-title" style="margin-bottom:8px;">Join Existing Room</div>
              <input id="roomJoinCodeInput" type="text" maxlength="8" value="${esc(prefill)}" placeholder="CODE (e.g. KTN492)"
                style="width:100%; padding:8px 10px; margin-bottom:8px; text-transform:uppercase; font-family:var(--font-mono); font-weight:700; letter-spacing:2px; background:var(--bg-input); border:1px solid var(--border-strong); color:var(--text-strong); border-radius:8px;">
              <button type="button" id="roomJoinBtn" class="mk-btn" style="width:100%; padding:9px;">Join Room →</button>
            </div>
          </div>
        </div>`;

      $('roomCreateBtn').onclick = async () => {
        const name = $('roomDisplayNameInput').value;
        $('roomCreateBtn').disabled = true;
        try { await window.BombRooms.createRoom(name); } finally { renderRoomModal(); }
      };
      $('roomJoinBtn').onclick = async () => {
        const name = $('roomDisplayNameInput').value;
        const code = $('roomJoinCodeInput').value;
        $('roomJoinBtn').disabled = true;
        try { await window.BombRooms.joinRoom(code, name); } finally { renderRoomModal(); }
      };
      $('roomJoinCodeInput').onkeydown = (e) => {
        if (e.key === 'Enter') $('roomJoinBtn').click();
      };
      return;
    }

    const r = status.room;
    const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(r.code)}`;
    const syncStateLabel = status.localMode
      ? 'Local Tab Sync'
      : (status.reconnecting ? 'Reconnecting…' : 'Live Synced');
    const dotClass = status.reconnecting ? 'room-badge-warn' : 'room-badge-live';

    body.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:14px;">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px;">
          <div>
            <div class="mk-label">Room Code</div>
            <div class="room-code-box" style="margin-top:4px;">${esc(r.code)}</div>
          </div>
          <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px;">
            <span style="display:inline-flex; align-items:center; gap:6px; font-size:12px; font-weight:700;">
              <span class="${dotClass}"></span> ${esc(syncStateLabel)}
            </span>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" id="roomCopyInviteBtn" class="mk-btn gold">📋 Copy Invite Link</button>
              <button type="button" id="roomPushNowBtn" class="mk-btn">↑ Push Manuals</button>
            </div>
          </div>
        </div>

        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
          <label class="mk-label" for="roomRenameInput">Your Name:</label>
          <input id="roomRenameInput" type="text" maxlength="24" value="${esc(status.session?.displayName || '')}"
            style="flex:1; min-width:140px; padding:6px 10px; background:var(--bg-input); border:1px solid var(--border-strong); color:var(--text-strong); border-radius:8px; font-size:12.5px;">
          <button type="button" id="roomRenameBtn" class="mk-btn small">Update Name</button>
        </div>

        <label style="display:flex; align-items:center; gap:8px; font-size:12.5px; cursor:pointer;">
          <input type="checkbox" id="roomAutoSyncChk" ${status.autoSync ? 'checked' : ''}>
          <span>Automatically sync pasted/edited game manuals, serial &amp; edgework with room</span>
        </label>

        ${status.isHost ? `
          <div style="display:flex; gap:8px; flex-wrap:wrap; padding:10px; background:var(--bg-surface); border:1px solid var(--border); border-radius:10px;">
            <span class="mk-label" style="align-self:center;">Host Controls:</span>
            <button type="button" id="roomLockToggleBtn" class="mk-btn small">${r.locked ? '🔓 Unlock Edits' : '🔒 Lock Edits'}</button>
            <button type="button" id="roomCloseBtn" class="mk-btn small" style="color:var(--red); border-color:var(--red-border);">Close Room</button>
          </div>` : (r.locked ? `<div class="mk-warn" style="margin:0;">Host has locked shared manual edits (read-only mode).</div>` : '')}

        <div>
          <div class="mk-label" style="margin-bottom:6px;">Connected Participants (${r.participants.length})</div>
          ${r.participants.map((p) => `
            <div class="room-member-row">
              <div style="display:flex; align-items:center; gap:8px;">
                <span class="room-badge-live"></span>
                <strong>${esc(p.name)}</strong>
                ${p.isHost ? '<span class="cmd-row-tag" style="color:var(--accent-bright); border-color:var(--accent-border);">HOST</span>' : ''}
                ${p.id === status.session?.pid ? '<span class="cmd-row-tag">YOU</span>' : ''}
              </div>
              ${status.isHost && !p.isHost ? `
                <div style="display:flex; gap:5px;">
                  <button type="button" class="mk-btn small" data-host-transfer="${esc(p.id)}">Make Host</button>
                  <button type="button" class="mk-btn small" style="color:var(--red);" data-host-kick="${esc(p.id)}">Remove</button>
                </div>` : ''}
            </div>`).join('')}
        </div>

        <div>
          <div class="mk-label" style="margin-bottom:6px;">Recent Activity</div>
          <div class="room-activity-box">
            ${(r.activity || []).slice().reverse().map((a) => {
              const t = a.at ? new Date(a.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
              return `<div class="room-act-row"><span>• ${esc(a.text)}</span>${t ? `<span class="room-act-time">${esc(t)}</span>` : ''}</div>`;
            }).join('') || '<div class="room-act-row">No activity yet</div>'}
          </div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; padding-top:8px; border-top:1px solid var(--border);">
          <span style="font-size:11.5px; color:var(--text-muted);">Scoped to fictional game manuals only.</span>
          <button type="button" id="roomLeaveBtn" class="mk-btn" style="color:var(--red); border-color:var(--red-border);">Leave Room</button>
        </div>
      </div>`;

    $('roomCopyInviteBtn').onclick = () => {
      navigator.clipboard?.writeText(inviteUrl).then(
        () => UI.toast('Invite link copied to clipboard', 'ok'),
        () => UI.toast(inviteUrl, 'info', 4000)
      );
    };
    $('roomPushNowBtn').onclick = () => window.BombRooms.pushState(true);
    $('roomRenameBtn').onclick = () => window.BombRooms.renameSelf($('roomRenameInput').value);
    $('roomRenameInput').onkeydown = (e) => { if (e.key === 'Enter') $('roomRenameBtn').click(); };
    $('roomAutoSyncChk').onchange = (e) => window.BombRooms.setAutoSync(e.target.checked);
    $('roomLeaveBtn').onclick = () => window.BombRooms.leaveRoom();

    const lockBtn = $('roomLockToggleBtn');
    if (lockBtn) lockBtn.onclick = () => window.BombRooms.hostOp(r.locked ? 'unlock' : 'lock');
    const closeBtn = $('roomCloseBtn');
    if (closeBtn) closeBtn.onclick = () => {
      if (window.confirm('Close this room for all participants?')) window.BombRooms.hostOp('close');
    };
    body.querySelectorAll('[data-host-kick]').forEach((btn) => {
      btn.onclick = () => window.BombRooms.hostOp('kick', btn.dataset.hostKick);
    });
    body.querySelectorAll('[data-host-transfer]').forEach((btn) => {
      btn.onclick = () => window.BombRooms.hostOp('transfer', btn.dataset.hostTransfer);
    });
  }

  // ── Settings & Keyboard Shortcuts Modal ────────────────────────
  function openSettingsModal() {
    const bd = $('settingsBackdrop');
    const body = $('settingsModalBody');
    if (!bd || !body) return;
    const p = S.getPrefs();
    const sc = p.shortcuts || {};
    bd.classList.add('open');

    const shortcutRow = (key, label) => `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 0; border-bottom:1px solid var(--border);">
        <span style="font-size:13px;">${esc(label)}</span>
        <input type="text" class="sc-capture-input" data-sc-key="${key}" value="${esc(sc[key] || '')}" readonly
          style="width:130px; text-align:center; font-family:var(--font-mono); font-size:12px; font-weight:700; padding:5px 8px; background:var(--bg-input); border:1px solid var(--border-strong); color:var(--accent-bright); border-radius:6px; cursor:pointer;"
          title="Click and press a key combination">
      </div>`;

    body.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:14px;">
        <div class="mk-card" style="margin:0;">
          <div class="mk-card-title" style="margin-bottom:8px;">Display &amp; Workspace Preferences</div>
          <div style="display:flex; gap:10px; flex-wrap:wrap;">
            <button type="button" class="mk-btn" id="setThemeBtn">Theme: ${p.theme === 'light' ? '☀ Light' : '☾ Dark'}</button>
            <button type="button" class="mk-btn" id="setDensityBtn">Density: ${p.density === 'compact' ? 'Compact' : 'Comfortable'}</button>
            <button type="button" class="mk-btn" id="setZenBtn">Distraction-Free: ${p.zen ? 'ON' : 'OFF'}</button>
          </div>
        </div>
        <div class="mk-card" style="margin:0;">
          <div class="mk-card-title" style="margin-bottom:8px;">Customizable Keyboard Shortcuts (click a box &amp; press combo)</div>
          ${shortcutRow('commandPalette', 'Open Command Palette')}
          ${shortcutRow('toggleMode', 'Switch Single / Workspace Mode')}
          ${shortcutRow('toggleSidebar', 'Toggle Navigation Sidebar')}
          ${shortcutRow('toggleNotes', 'Toggle Notes & Edgework Drawer')}
          ${shortcutRow('toggleTheme', 'Toggle Dark / Light Theme')}
          ${shortcutRow('toggleZen', 'Toggle Distraction-Free Mode')}
          <div style="margin-top:10px; font-size:11.5px; color:var(--text-muted);">
            Also built-in: <kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd> Undo &amp; Redo · <kbd>Ctrl+V</kbd> Paste image/URL into active module · <kbd>Esc</kbd> Close modal/Zen mode.
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <button type="button" id="setResetPrefsBtn" class="mk-btn" style="color:var(--red); border-color:var(--red-border);">Reset All Preferences</button>
          <button type="button" id="setDoneBtn" class="mk-btn gold">Done</button>
        </div>
      </div>`;

    $('setThemeBtn').onclick = () => { toggleTheme(); openSettingsModal(); };
    $('setDensityBtn').onclick = () => { toggleDensity(); openSettingsModal(); };
    $('setZenBtn').onclick = () => { toggleZen(); openSettingsModal(); };
    $('setDoneBtn').onclick = () => bd.classList.remove('open');
    $('setResetPrefsBtn').onclick = () => {
      if (window.confirm('Reset theme, shortcuts, layout preferences, and pinned modules to defaults?')) {
        S.resetPrefs();
        updatePrefsBadges();
        renderSidebar();
        renderQuickStrip();
        openSettingsModal();
        UI.toast('Preferences reset to defaults', 'info');
      }
    };

    body.querySelectorAll('.sc-capture-input').forEach((inp) => {
      inp.addEventListener('keydown', (e) => {
        e.preventDefault();
        if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
        const combo = formatKeyCombo(e);
        inp.value = combo;
        const scPatch = {};
        scPatch[inp.dataset.scKey] = combo;
        S.updatePrefs({ shortcuts: scPatch });
        UI.toast(`Shortcut updated: ${combo}`, 'ok', 1600);
      });
    });
  }

  // ── Bomb Overview Auto-Detect Scanner Modal ──────────────────
  let lastBombScan = null;
  window.addEventListener('ktane:bomb-scanned', (ev) => {
    if (ev?.detail) lastBombScan = ev.detail;
  });

  function openBombScanModal() {
    const bd = $('scanBackdrop');
    if (!bd) return;
    bd.classList.add('open');
    renderBombScanModal();
  }

  function closeBombScanModal() {
    $('scanBackdrop')?.classList.remove('open');
  }

  function renderBombScanModal() {
    const body = $('scanModalBody');
    if (!body) return;

    const moduleOptions = [
      `<option value="">— Ignore / No solver panel —</option>`,
      ...MODULES.filter((m) => m.category !== 'guides').map((m) => `<option value="${esc(m.sectionId)}">${esc(m.icon)} ${esc(m.name)}</option>`)
    ].join('');

    const scan = lastBombScan;
    body.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:12px;">
        <div id="scanDropzone" class="scan-dropzone">
          <input id="scanFileInput" type="file" accept="image/*" hidden>
          <div style="font-size:26px;">📷💣</div>
          <div style="font-weight:700; color:var(--text-strong); margin-top:4px;">Drop, Click, or Paste (Ctrl+V) a Full Bomb Screenshot</div>
          <div style="font-size:12px; color:var(--text-dim); margin-top:3px;">Reads every module title, Red/Green LEDs, duplicate counts, Red Battery border, and optional bomb timer.</div>
        </div>
        <div id="scanStatusMsg" style="font-size:12.5px; color:var(--accent-bright); min-height:18px; text-align:center;">${scan ? `✓ Detected ${scan.rows}×${scan.cols} bomb grid (${scan.cards.length} modules)` : ''}</div>
        ${scan ? `
          <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; padding:8px 10px; background:var(--bg-surface); border:1px solid var(--border); border-radius:8px;">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              <span class="cmd-row-tag">${scan.rows}×${scan.cols} Grid</span>
              ${scan.hasRedBatteryBorder ? '<span class="cmd-row-tag" style="color:var(--red); border-color:var(--red-border);">🔋 Red Battery Border</span>' : ''}
              ${scan.cards.some((c) => c.needy) ? '<span class="cmd-row-tag" style="color:var(--accent-bright); border-color:var(--accent-border);">🔔 Needy Present</span>' : ''}
            </div>
            <div style="display:flex; gap:6px;">
              <button type="button" id="scanSelectUnsolvedBtn" class="mk-btn small">Unsolved Only</button>
              <button type="button" id="scanSelectAllBtn" class="mk-btn small">Select All</button>
            </div>
          </div>

          <div class="scan-results-list" id="scanResultsList">
            ${scan.cards.map((card, idx) => {
              const checked = card.led !== 'solved' && Boolean(card.sectionId);
              return `
                <div class="scan-row">
                  <label style="display:flex; align-items:center; gap:8px; cursor:pointer; flex:1 1 200px; min-width:0;">
                    <input type="checkbox" class="scan-card-chk" data-scan-idx="${idx}" ${checked ? 'checked' : ''}>
                    <span class="scan-led ${esc(card.led)}" title="${card.led === 'solved' ? 'Solved (Green LED)' : 'Unsolved (Red LED)'}"></span>
                    <span style="font-weight:700; color:var(--text-strong); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(card.label)}</span>
                    <span style="font-size:11px; color:var(--text-muted); font-family:var(--font-mono);">(${esc(card.rawText || '?')})</span>
                  </label>
                  <select class="scan-card-sel" data-scan-idx="${idx}" style="max-width:210px; padding:4px 8px; background:var(--bg-input); border:1px solid var(--border-strong); color:var(--text-strong); border-radius:6px; font-size:12px;">
                    ${moduleOptions}
                  </select>
                </div>`;
            }).join('')}
            ${scan.hasRedBatteryBorder ? `
              <div class="scan-row" style="border-color:var(--red-border);">
                <label style="display:flex; align-items:center; gap:8px; cursor:pointer;">
                  <input type="checkbox" id="scanIncludeBatteriesChk" checked>
                  <span class="scan-led unsolved"></span>
                  <span style="font-weight:700; color:var(--text-strong);">🔋 Red Bomb Border → Open Batteries Module</span>
                </label>
              </div>` : ''}
          </div>

          <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; padding:10px; background:var(--bg-surface); border:1px solid var(--border); border-radius:8px; font-size:12.5px;">
            <label style="display:inline-flex; align-items:center; gap:6px;">
              <span>Timer:</span>
              <input id="scanTimerInput" type="text" maxlength="6" value="${esc(scan.detectedTimer || '06:00')}" style="width:74px; text-align:center; font-family:var(--font-mono); font-weight:700; padding:4px 6px; background:var(--bg-input); border:1px solid var(--border-strong); color:var(--text-strong); border-radius:6px;">
            </label>
            <label style="display:inline-flex; align-items:center; gap:5px; cursor:pointer;">
              <input id="scanAutoStartTimerChk" type="checkbox" ${scan.detectedTimer ? 'checked' : ''}> Start timer
            </label>
            <label style="display:inline-flex; align-items:center; gap:5px; cursor:pointer;">
              <input id="scanNeedyChk" type="checkbox" ${scan.cards.some((c) => c.needy) ? 'checked' : ''}> Arm 30s Needy reminder
            </label>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding-top:6px;">
            <label style="display:inline-flex; align-items:center; gap:6px; font-size:12.5px; cursor:pointer;">
              <input id="scanClearWsChk" type="checkbox" checked> Clear current workspace panels first
            </label>
            <button type="button" id="scanOpenSelectedBtn" class="mk-btn gold">🚀 Open Selected in Workspace</button>
          </div>
        ` : ''}
      </div>`;

    const dz = $('scanDropzone');
    const fi = $('scanFileInput');
    const st = $('scanStatusMsg');

    const handleBombFile = (file) => {
      if (!file) return;
      const bUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = async () => {
        try {
          if (st) st.textContent = 'Scanning bomb grid…';
          lastBombScan = await window.BombScanner.scanBombImage(img, (msg) => {
            if (st) st.textContent = msg;
          });
          renderBombScanModal();
        } catch (err) {
          if (st) st.innerHTML = `<span style="color:var(--red);">⚠ ${esc(err.message || 'Could not scan bomb image')}</span>`;
        } finally {
          setTimeout(() => { try { URL.revokeObjectURL(bUrl); } catch {} }, 2000);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(bUrl);
        if (st) st.innerHTML = '<span style="color:var(--red);">⚠ Could not load that image file.</span>';
      };
      img.src = bUrl;
    };

    if (dz && fi) {
      dz.onclick = () => fi.click();
      fi.onchange = () => { if (fi.files?.[0]) handleBombFile(fi.files[0]); fi.value = ''; };
      dz.ondragover = (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.add('dragover'); };
      dz.ondragleave = (e) => { e.preventDefault(); dz.classList.remove('dragover'); };
      dz.ondrop = (e) => {
        e.preventDefault(); e.stopPropagation(); dz.classList.remove('dragover');
        if (e.dataTransfer?.files?.[0]) handleBombFile(e.dataTransfer.files[0]);
        else if (window.BombDragDrop) {
          window.BombDragDrop.handleDataTransfer(e.dataTransfer, (file) => { if (file) handleBombFile(file); });
        }
      };
    }

    if (scan) {
      body.querySelectorAll('.scan-card-sel').forEach((sel) => {
        const idx = Number(sel.dataset.scanIdx);
        sel.value = scan.cards[idx]?.sectionId || '';
        sel.onchange = () => {
          const chk = body.querySelector(`.scan-card-chk[data-scan-idx="${idx}"]`);
          if (chk) chk.checked = Boolean(sel.value);
        };
      });
      $('scanSelectUnsolvedBtn')?.addEventListener('click', () => {
        body.querySelectorAll('.scan-card-chk').forEach((chk) => {
          const idx = Number(chk.dataset.scanIdx);
          const sel = body.querySelector(`.scan-card-sel[data-scan-idx="${idx}"]`);
          chk.checked = scan.cards[idx]?.led !== 'solved' && Boolean(sel?.value);
        });
      });
      $('scanSelectAllBtn')?.addEventListener('click', () => {
        body.querySelectorAll('.scan-card-chk').forEach((chk) => {
          const idx = Number(chk.dataset.scanIdx);
          const sel = body.querySelector(`.scan-card-sel[data-scan-idx="${idx}"]`);
          chk.checked = Boolean(sel?.value);
        });
      });
      $('scanOpenSelectedBtn')?.addEventListener('click', () => {
        const chosen = [];
        body.querySelectorAll('.scan-card-chk').forEach((chk) => {
          if (!chk.checked) return;
          const idx = Number(chk.dataset.scanIdx);
          const sel = body.querySelector(`.scan-card-sel[data-scan-idx="${idx}"]`);
          if (sel?.value) chosen.push(sel.value);
        });
        if ($('scanIncludeBatteriesChk')?.checked && !chosen.includes('batteriesSection')) {
          chosen.push('batteriesSection');
        }
        window.BombScanner.applyScanSelectionToWorkspace(chosen, {
          clearFirst: Boolean($('scanClearWsChk')?.checked),
          timerStr: $('scanTimerInput')?.value || '',
          autoStartTimer: Boolean($('scanAutoStartTimerChk')?.checked),
          enableNeedy: Boolean($('scanNeedyChk')?.checked)
        });
        closeBombScanModal();
      });
    }
  }

  // ── Bug Report Modal ─────────────────────────────────────────
  let bugScreenshotDataUrl = '';

  function openBugReportModal() {
    const bd = $('bugBackdrop');
    if (!bd) return;
    bd.classList.add('open');
    renderBugReportModal();
  }

  function closeBugReportModal() {
    $('bugBackdrop')?.classList.remove('open');
  }

  function compressBugImage(file, cb) {
    const bUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        const sc = Math.min(1, 960 / Math.max(iw, ih));
        const cw = Math.max(1, Math.round(iw * sc));
        const ch = Math.max(1, Math.round(ih * sc));
        const cv = document.createElement('canvas');
        cv.width = cw;
        cv.height = ch;
        cv.getContext('2d').drawImage(img, 0, 0, cw, ch);
        let dataUrl = cv.toDataURL('image/jpeg', 0.78);
        if (dataUrl.length > 520000) dataUrl = cv.toDataURL('image/jpeg', 0.55);
        cb(dataUrl);
      } catch {
        cb('');
      } finally {
        URL.revokeObjectURL(bUrl);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(bUrl); cb(''); };
    img.src = bUrl;
  }

  function renderBugReportModal() {
    const body = $('bugModalBody');
    if (!body) return;
    const prefs = S.getPrefs();
    const activeMod = getModuleMeta(prefs.activeSection);
    const reporterName = window.BombRooms?.getDiscordDisplayName?.() || window.__bombAuthUser?.username || window.BombRooms?.getSavedName?.() || 'User';

    body.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:12px;">
        <div style="font-size:12.5px; color:var(--text-dim);">
          Reporting as <strong>${esc(reporterName)}</strong> · Active module: <span class="cmd-row-tag">${esc(activeMod?.name || prefs.activeSection || 'General')}</span>
        </div>
        <div>
          <label class="mk-label" for="bugMessageInput">What went wrong?</label>
          <textarea id="bugMessageInput" rows="4" maxlength="2000" placeholder="Describe the issue, wrong answer, or UI glitch..."
            style="width:100%; margin-top:5px; padding:10px 12px; background:var(--bg-input); border:1px solid var(--border-strong); color:var(--text-strong); border-radius:8px; resize:vertical; font-family:var(--font-sans); font-size:13px;"></textarea>
        </div>
        <div id="bugDropzone" class="scan-dropzone" style="padding:14px;">
          <input id="bugFileInput" type="file" accept="image/*" hidden>
          ${bugScreenshotDataUrl
            ? `<div style="display:flex; flex-direction:column; align-items:center; gap:8px;">
                <img src="${esc(bugScreenshotDataUrl)}" alt="Attached screenshot" style="max-width:100%; max-height:170px; border-radius:8px; border:1px solid var(--border-strong);">
                <button type="button" id="bugRemoveImgBtn" class="mk-btn small" style="color:var(--red);">Remove Screenshot</button>
              </div>`
            : `<div style="font-size:13px; color:var(--text-dim);">📸 Drop, Click, or Paste (<strong>Ctrl+V</strong>) an optional screenshot</div>`}
        </div>
        <div style="display:flex; justify-content:flex-end; gap:8px; padding-top:4px;">
          <button type="button" id="bugCancelBtn" class="mk-btn">Cancel</button>
          <button type="button" id="bugSubmitBtn" class="mk-btn gold">Send Bug Report</button>
        </div>
      </div>`;

    const dz = $('bugDropzone');
    const fi = $('bugFileInput');
    const attachFile = (file) => {
      if (!file) return;
      compressBugImage(file, (url) => {
        if (!url) { UI.toast('Could not process that screenshot', 'err'); return; }
        const draft = $('bugMessageInput')?.value || '';
        bugScreenshotDataUrl = url;
        renderBugReportModal();
        if ($('bugMessageInput')) $('bugMessageInput').value = draft;
      });
    };

    if (dz && fi) {
      dz.onclick = (e) => { if (!e.target.closest('#bugRemoveImgBtn')) fi.click(); };
      fi.onchange = () => { if (fi.files?.[0]) attachFile(fi.files[0]); fi.value = ''; };
      dz.ondragover = (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.add('dragover'); };
      dz.ondragleave = (e) => { e.preventDefault(); dz.classList.remove('dragover'); };
      dz.ondrop = (e) => {
        e.preventDefault(); e.stopPropagation(); dz.classList.remove('dragover');
        if (e.dataTransfer?.files?.[0]) attachFile(e.dataTransfer.files[0]);
      };
    }

    $('bugRemoveImgBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const draft = $('bugMessageInput')?.value || '';
      bugScreenshotDataUrl = '';
      renderBugReportModal();
      if ($('bugMessageInput')) $('bugMessageInput').value = draft;
    });

    $('bugCancelBtn')?.addEventListener('click', closeBugReportModal);
    $('bugSubmitBtn')?.addEventListener('click', async () => {
      const msg = ($('bugMessageInput')?.value || '').trim();
      if (!msg && !bugScreenshotDataUrl) {
        UI.toast('Please write a description or attach a screenshot first', 'err');
        return;
      }
      const btn = $('bugSubmitBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
      try {
        const res = await fetch('/api/reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: reporterName,
            discordId: window.__bombAuthUser?.discord_id || '',
            moduleId: prefs.activeSection || 'general',
            message: msg,
            screenshotDataUrl: bugScreenshotDataUrl,
            pageUrl: window.location.pathname + window.location.hash
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to submit report');
        bugScreenshotDataUrl = '';
        closeBugReportModal();
        UI.toast('🐞 Bug report submitted — visible in Admin Panel!', 'ok', 3000);
      } catch (err) {
        UI.toast(err.message || 'Could not submit bug report', 'err');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Send Bug Report'; }
      }
    });
  }

  function formatKeyCombo(e) {
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push('ctrl');
    if (e.altKey) parts.push('alt');
    if (e.shiftKey) parts.push('shift');
    parts.push(e.key.toLowerCase());
    return parts.join('+');
  }

  // ── Global Keyboard Shortcuts & Interactions ───────────────────
  function setupBindings() {
    // Sidebar search & categories
    $('sbSearchInput')?.addEventListener('input', (e) => {
      sbQuery = e.target.value;
      renderSidebar();
    });
    $('sbCats')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cat]');
      if (!btn) return;
      sbCategory = btn.dataset.cat;
      renderSidebar();
    });
    $('sbList')?.addEventListener('click', (e) => {
      const addBtn = e.target.closest('[data-add]');
      if (addBtn) {
        e.stopPropagation();
        spawnModuleInstance(addBtn.dataset.add);
        return;
      }
      const closeInstBtn = e.target.closest('[data-close-inst]');
      if (closeInstBtn) {
        e.stopPropagation();
        removeModuleInstance(closeInstBtn.dataset.closeInst);
        return;
      }
      const pinBtn = e.target.closest('[data-pin]');
      if (pinBtn) {
        e.stopPropagation();
        toggleFavorite(pinBtn.dataset.pin);
        return;
      }
      const item = e.target.closest('[data-section]');
      if (item) openModule(item.dataset.section);
    });
    $('sbMobileScrim')?.addEventListener('click', () => {
      document.documentElement.removeAttribute('data-sidebar-mobile');
    });

    // Quick strip
    $('quickStrip')?.addEventListener('click', (e) => {
      const pill = e.target.closest('[data-section]');
      if (pill) openModule(pill.dataset.section);
    });

    // Workspace Dock
    $('wsDockPills')?.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('[data-close]');
      if (closeBtn) {
        e.stopPropagation();
        removeModuleInstance(closeBtn.dataset.close);
        return;
      }
      const chip = e.target.closest('[data-jump]');
      if (chip) {
        const id = chip.dataset.jump;
        focusSection(id);
        $(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    $('wsCollapseAllBtn')?.addEventListener('click', () => collapseAllPanels(true));
    $('wsExpandAllBtn')?.addEventListener('click', () => collapseAllPanels(false));
    $('wsClearAllBtn')?.addEventListener('click', clearWorkspacePanels);

    // Topbar buttons
    $('tbSidebarBtn')?.addEventListener('click', toggleSidebar);
    $('tbBackBtn')?.addEventListener('click', () => goHistory(-1));
    $('tbFwdBtn')?.addEventListener('click', () => goHistory(1));
    $('tbCmdBtn')?.addEventListener('click', openCommandPalette);
    $('tbModeSingle')?.addEventListener('click', () => setMode('single'));
    $('tbModeWorkspace')?.addEventListener('click', () => setMode('workspace'));
    $('tbScanBtn')?.addEventListener('click', openBombScanModal);
    $('tbRoomBtn')?.addEventListener('click', () => window.openRoomModal());
    $('tbNotesBtn')?.addEventListener('click', () => toggleNotesDrawer());
    $('tbUndoBtn')?.addEventListener('click', () => S.undo(S.getPrefs().activeSection));
    $('tbRedoBtn')?.addEventListener('click', () => S.redo(S.getPrefs().activeSection));
    $('tbThemeBtn')?.addEventListener('click', toggleTheme);
    $('tbDensityBtn')?.addEventListener('click', toggleDensity);
    $('tbZenBtn')?.addEventListener('click', toggleZen);
    $('tbBugBtn')?.addEventListener('click', openBugReportModal);
    $('tbSettingsBtn')?.addEventListener('click', openSettingsModal);
    $('zenExitPill')?.addEventListener('click', toggleZen);

    // Focus any workspace panel when interacting inside it
    $('workspaceStage')?.addEventListener('pointerdown', (e) => {
      if (S.getPrefs().mode !== 'workspace') return;
      const sec = e.target.closest('.page-section.ws-open');
      if (sec && sec.id !== S.getPrefs().activeSection) {
        focusSection(sec.id);
      }
    });

    // Command Palette bindings
    $('cmdBackdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'cmdBackdrop') closeCommandPalette();
    });
    $('cmdInput')?.addEventListener('input', (e) => renderCommandList(e.target.value));
    $('cmdInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        cmdSelectedIdx = Math.min(cmdResults.length - 1, cmdSelectedIdx + 1);
        paintCommandRows();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        cmdSelectedIdx = Math.max(0, cmdSelectedIdx - 1);
        paintCommandRows();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        executeCommandItem(cmdResults[cmdSelectedIdx], e.shiftKey);
      } else if (e.key === 'Escape') {
        closeCommandPalette();
      }
    });
    $('cmdList')?.addEventListener('click', (e) => {
      const row = e.target.closest('[data-cmd-idx]');
      if (row) executeCommandItem(cmdResults[Number(row.dataset.cmdIdx)], e.shiftKey);
    });

    // Notes Drawer bindings
    $('notesCloseBtn')?.addEventListener('click', () => toggleNotesDrawer(false));
    $('notesTabPersonal')?.addEventListener('click', () => {
      activeNotesTab = 'personal';
      $('notesTabPersonal').classList.add('on');
      $('notesTabShared').classList.remove('on');
      $('notesPersonalPane').style.display = 'flex';
      $('notesSharedPane').style.display = 'none';
    });
    $('notesTabShared')?.addEventListener('click', () => {
      activeNotesTab = 'shared';
      $('notesTabShared').classList.add('on');
      $('notesTabPersonal').classList.remove('on');
      $('notesSharedPane').style.display = 'flex';
      $('notesPersonalPane').style.display = 'none';
    });
    $('notesPersonalArea')?.addEventListener('input', (e) => {
      S.updatePrefs({ notes: { personal: e.target.value } });
    });
    const saveEdgework = () => {
      S.updatePrefs({
        notes: {
          edgework: {
            batteries: $('ewBatteries')?.value || '',
            parallel: $('ewParallel')?.value || 'unknown',
            indicators: $('ewIndicators')?.value || ''
          }
        }
      });
    };
    $('ewBatteries')?.addEventListener('input', saveEdgework);
    $('ewParallel')?.addEventListener('change', saveEdgework);
    $('ewIndicators')?.addEventListener('input', saveEdgework);
    document.querySelectorAll('[data-note-sym]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const area = activeNotesTab === 'shared' ? $('notesSharedArea') : $('notesPersonalArea');
        if (!area) return;
        const pos = area.selectionStart ?? area.value.length;
        area.value = area.value.slice(0, pos) + btn.dataset.noteSym + area.value.slice(pos);
        area.dispatchEvent(new Event('input', { bubbles: true }));
        area.focus();
      });
    });

    // Modal close buttons
    $('roomCloseModalBtn')?.addEventListener('click', closeRoomModal);
    $('roomBackdrop')?.addEventListener('click', (e) => { if (e.target.id === 'roomBackdrop') closeRoomModal(); });
    $('settingsCloseModalBtn')?.addEventListener('click', () => $('settingsBackdrop')?.classList.remove('open'));
    $('settingsBackdrop')?.addEventListener('click', (e) => { if (e.target.id === 'settingsBackdrop') $('settingsBackdrop').classList.remove('open'); });
    $('scanCloseModalBtn')?.addEventListener('click', closeBombScanModal);
    $('scanBackdrop')?.addEventListener('click', (e) => { if (e.target.id === 'scanBackdrop') closeBombScanModal(); });
    $('bugCloseModalBtn')?.addEventListener('click', closeBugReportModal);
    $('bugBackdrop')?.addEventListener('click', (e) => { if (e.target.id === 'bugBackdrop') closeBugReportModal(); });

    // Intercept Ctrl+V paste while Bomb Scanner or Bug Report modal is open
    window.addEventListener('paste', (e) => {
      const scanOpen = $('scanBackdrop')?.classList.contains('open');
      const bugOpen = $('bugBackdrop')?.classList.contains('open');
      if (!scanOpen && !bugOpen) return;
      const targetInputId = scanOpen ? 'scanFileInput' : 'bugFileInput';
      const items = [...(e.clipboardData?.items || [])];
      const imgItem = items.find((it) => it.type && it.type.startsWith('image/'));
      if (imgItem) {
        e.preventDefault();
        e.stopPropagation();
        const file = imgItem.getAsFile();
        if (file) {
          const inp = $(targetInputId);
          if (inp && window.BombDragDrop) window.BombDragDrop.feedFileToInput(inp, file);
        }
      } else if (window.BombDragDrop && e.clipboardData) {
        const txt = e.clipboardData.getData('text/plain') || e.clipboardData.getData('text/html');
        const url = window.BombDragDrop.extractImageUrl(txt);
        if (url) {
          e.preventDefault();
          e.stopPropagation();
          window.BombDragDrop.fetchImageBlob(url, (file) => {
            const inp = $(targetInputId);
            if (inp && file) window.BombDragDrop.feedFileToInput(inp, file);
          });
        }
      }
    }, true);

    // Global Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      const combo = formatKeyCombo(e);
      const sc = S.getPrefs().shortcuts || {};

      if (e.key === 'Escape') {
        if ($('bugBackdrop')?.classList.contains('open')) { closeBugReportModal(); return; }
        if ($('scanBackdrop')?.classList.contains('open')) { closeBombScanModal(); return; }
        if ($('cmdBackdrop')?.classList.contains('open')) { closeCommandPalette(); return; }
        if ($('roomBackdrop')?.classList.contains('open')) { closeRoomModal(); return; }
        if ($('settingsBackdrop')?.classList.contains('open')) { $('settingsBackdrop').classList.remove('open'); return; }
        if ($('notesDrawer')?.classList.contains('open')) { toggleNotesDrawer(false); return; }
        if (S.getPrefs().zen) { toggleZen(); return; }
      }

      if (combo === sc.commandPalette) { e.preventDefault(); openCommandPalette(); return; }
      if (combo === sc.toggleMode) { e.preventDefault(); setMode(S.getPrefs().mode === 'workspace' ? 'single' : 'workspace'); return; }
      if (combo === sc.toggleSidebar) { e.preventDefault(); toggleSidebar(); return; }
      if (combo === sc.toggleNotes) { e.preventDefault(); toggleNotesDrawer(); return; }
      if (combo === sc.toggleTheme) { e.preventDefault(); toggleTheme(); return; }
      if (combo === sc.toggleZen) { e.preventDefault(); toggleZen(); return; }

      // Undo/Redo when not typing inside a text field
      const tag = e.target?.tagName;
      const inText = tag === 'TEXTAREA' || (tag === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes(e.target.type));
      if (!inText) {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          S.undo(S.getPrefs().activeSection);
        } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
          e.preventDefault();
          S.redo(S.getPrefs().activeSection);
        }
      }
    });

    // Subscribe to Room status changes
    if (window.BombRooms) {
      window.BombRooms.subscribe(() => {
        if ($('roomBackdrop')?.classList.contains('open')) renderRoomModal();
        else {
          // Update just the topbar pill
          const st = window.BombRooms.getStatus();
          const pill = $('tbRoomBtn');
          if (pill) {
            if (st.connected && st.room) {
              const dotClass = st.reconnecting ? 'room-badge-warn' : 'room-badge-live';
              pill.className = 'tb-btn live';
              pill.innerHTML = `<span class="${dotClass}"></span> Room ${esc(st.room.code)} (${st.room.participants.length})`;
            } else {
              pill.className = 'tb-btn';
              pill.innerHTML = '👥 Room';
            }
          }
        }
      });
    }
  }

  function initShell() {
    S.applyVisualPrefs();

    if (IS_EMBED) {
      document.documentElement.setAttribute('data-embed', '1');
      document.documentElement.setAttribute('data-mode', 'single');
      const targetMod = BY_SECTION[EMBED_MOD] ? EMBED_MOD : 'solverSection';
      ensureModuleInitialized(targetMod);
      document.querySelectorAll('.page-section').forEach((el) => {
        el.classList.remove('ws-open', 'ws-collapsed');
        el.classList.toggle('active', el.id === targetMod);
      });
      if (typeof window.__bombSyncSerialFields === 'function') window.__bombSyncSerialFields();

      const reportHeight = () => {
        try {
          const activeSec = $(targetMod);
          const h = Math.max(420, (activeSec ? activeSec.scrollHeight : document.body.scrollHeight) + 16);
          window.parent?.postMessage({ type: 'ktane-embed-height', inst: EMBED_INST, height: h }, window.location.origin);
        } catch {}
      };
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(reportHeight);
        ro.observe($(targetMod) || document.body);
      }
      setTimeout(reportHeight, 120);
      setTimeout(reportHeight, 450);

      document.addEventListener('pointerdown', () => {
        try {
          window.parent?.postMessage({ type: 'ktane-embed-focus', inst: EMBED_INST }, window.location.origin);
        } catch {}
      }, true);

      window.addEventListener('message', (ev) => {
        if (ev.origin !== window.location.origin) return;
        if (ev.data?.type === 'ktane-sync-prefs') {
          if (ev.data.theme) document.documentElement.setAttribute('data-theme', ev.data.theme);
          if (ev.data.density) document.documentElement.setAttribute('data-density', ev.data.density);
        }
      });
      return;
    }

    setupBindings();
    updatePrefsBadges();

    window.addEventListener('message', (ev) => {
      if (ev.origin !== window.location.origin || !ev.data) return;
      if (ev.data.type === 'ktane-embed-height' && ev.data.inst) {
        const sec = $(ev.data.inst);
        const frame = sec?.querySelector?.('.ws-inst-frame');
        if (frame && Number(ev.data.height) > 0) {
          frame.style.height = `${Math.ceil(Number(ev.data.height))}px`;
        }
      } else if (ev.data.type === 'ktane-embed-focus' && ev.data.inst) {
        if (S.getPrefs().mode === 'workspace') focusSection(ev.data.inst);
      }
    });

    const prefs = S.getPrefs();
    renderTopbarMode();
    if (prefs.mode === 'workspace') {
      renderWorkspacePanels();
    } else {
      (prefs.extraInstances || []).forEach((id) => ensureInstanceSection(id));
      const target = (getModuleMeta(prefs.activeSection) ? prefs.activeSection : 'solverSection');
      openModule(target, { skipScroll: true });
    }
    renderSidebar();
    renderQuickStrip();
    syncNotesDrawerUI();

    // Detect production Auth HUD via MutationObserver & auth event (zero polling overhead)
    const hudObserver = () => {
      const hud = document.getElementById('__bombHud');
      document.body.classList.toggle('has-bomb-hud', Boolean(hud && hud.classList.contains('is-visible')));
    };
    const renderSidebarAuth = () => {
      const bar = $('sbAuthBar');
      const u = window.__bombAuthUser;
      if (!bar || !u || (u.status !== 'approved' && u.status !== 'trial')) {
        if (bar) bar.style.display = 'none';
        return;
      }
      const avatarUrl = (u.avatar && u.discord_id)
        ? `https://cdn.discordapp.com/avatars/${encodeURIComponent(u.discord_id)}/${encodeURIComponent(u.avatar)}.png?size=64`
        : '';
      bar.style.display = 'flex';
      bar.innerHTML = `
        <div style="display:flex; align-items:center; gap:7px; min-width:0;">
          ${avatarUrl ? `<img src="${esc(avatarUrl)}" alt="" style="width:20px; height:20px; border-radius:50%; flex-shrink:0; border:1px solid var(--accent-border);">` : ''}
          <span style="font-weight:700; color:var(--text-strong); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(u.username || 'Signed in')}</span>
        </div>
        <a href="/api/auth/logout" style="color:var(--text-muted); text-decoration:none; font-size:11px; flex-shrink:0;" title="Sign out">Sign out</a>`;
    };
    hudObserver();
    renderSidebarAuth();
    window.addEventListener('ktane:auth-updated', () => { hudObserver(); renderSidebarAuth(); });
    if (typeof MutationObserver !== 'undefined') {
      const mo = new MutationObserver(hudObserver);
      const hudEl = document.getElementById('__bombHud');
      if (hudEl) mo.observe(hudEl, { attributes: true, attributeFilter: ['class'] });
      else mo.observe(document.body, { childList: true });
    }
  }

  window.BombWorkspace = {
    openModule,
    spawnModuleInstance,
    removeModuleInstance,
    openBombScanModal,
    openBugReportModal,
    focusSection,
    setMode,
    toggleTheme,
    toggleDensity,
    toggleZen,
    openCommandPalette,
    toggleNotesDrawer,
    ensureModuleInitialized
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initShell);
  else initShell();
})();
