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

  // ── Module Lazy Initialization (Data-Driven + Safe Error Boundary) ──
  const initializedSections = new Set();

  function ensureModuleInitialized(sectionId) {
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
    const sec = $(sectionId);
    const mod = BY_SECTION[sectionId];
    if (!sec || !mod) return;

    let bar = sec.querySelector(':scope > .ws-panel-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'ws-panel-bar';
      bar.innerHTML = `
        <div class="ws-panel-title-wrap">
          <span class="ws-panel-cat">${esc(mod.category)}</span>
          <span class="ws-panel-name">${esc(mod.icon)} ${esc(mod.name)}</span>
          <span class="ws-paste-badge" title="Ctrl+V pastes into this panel">⚡ PASTE TARGET</span>
        </div>
        <div class="ws-panel-actions">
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
        if (act === 'up') moveWorkspacePanel(sectionId, -1);
        else if (act === 'down') moveWorkspacePanel(sectionId, 1);
        else if (act === 'collapse') togglePanelCollapse(sectionId);
        else if (act === 'solo') {
          setMode('single');
          openModule(sectionId);
        } else if (act === 'remove') removeWorkspacePanel(sectionId);
      });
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

  // ── Open Module (Honors Mode A vs Mode B) ──────────────────────
  function openModule(sectionId, opts = {}) {
    if (!BY_SECTION[sectionId]) return;
    const prefs = S.getPrefs();

    // Update recents
    const recents = [sectionId, ...(prefs.recents || []).filter((x) => x !== sectionId)].slice(0, 6);
    S.updatePrefs({ recents });

    ensureModuleInitialized(sectionId);

    if (prefs.mode === 'workspace') {
      let panels = [...(prefs.workspacePanels || [])];
      if (panels.includes(sectionId)) {
        // Duplicate protection: scroll & focus existing panel
        if (!opts.silent) {
          UI.toast(`${BY_SECTION[sectionId].name} is already open — jumped to panel`, 'info', 2000);
        }
        // Uncollapse if collapsed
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

    // Re-sync global serial bar into newly shown fields
    if (typeof window.__bombSyncSerialFields === 'function') window.__bombSyncSerialFields();
    // Close mobile sidebar after selecting
    document.documentElement.removeAttribute('data-sidebar-mobile');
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
    S.updatePrefs({ workspacePanels: [], collapsedPanels: {} });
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
      const m = BY_SECTION[id];
      if (!m) return '';
      const focused = prefs.activeSection === id;
      return `<div class="ws-dock-chip ${focused ? 'focused' : ''}" data-jump="${id}">
        <span>${m.icon} ${esc(m.shortName)}</span>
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

    const renderItem = (m) => {
      const isActive = active === m.sectionId;
      const isOpen = prefs.mode === 'workspace' && openSet.has(m.sectionId);
      const isFav = favSet.has(m.sectionId);
      return `<div class="sb-item ${isActive ? 'is-active' : ''} ${isOpen ? 'is-open' : ''}" data-section="${m.sectionId}" title="${esc(m.desc)}">
        <span class="sb-item-icon">${m.icon}</span>
        <span class="sb-item-name">${esc(m.name)}</span>
        ${isOpen ? '<span class="sb-open-dot" title="Open in workspace"></span>' : ''}
        <button type="button" class="sb-pin-btn ${isFav ? 'pinned' : ''}" data-pin="${m.sectionId}" title="${isFav ? 'Unpin' : 'Pin to Favorites'}">★</button>
      </div>`;
    };

    let html = '';
    if (!q && sbCategory === 'all') {
      const favMods = (prefs.favorites || []).map((id) => BY_SECTION[id]).filter(Boolean);
      if (favMods.length) {
        html += `<div class="sb-group-lbl"><span>Pinned</span><span>${favMods.length}</span></div>`;
        html += favMods.map(renderItem).join('');
      }
      const recentMods = (prefs.recents || [])
        .filter((id) => !favSet.has(id))
        .slice(0, 4)
        .map((id) => BY_SECTION[id])
        .filter(Boolean);
      if (recentMods.length) {
        html += `<div class="sb-group-lbl"><span>Recent</span></div>`;
        html += recentMods.map(renderItem).join('');
      }
      html += `<div class="sb-group-lbl"><span>All Modules</span><span>${MODULES.length}</span></div>`;
      html += MODULES.map(renderItem).join('');
    } else {
      html += `<div class="sb-group-lbl"><span>Matches</span><span>${filtered.length}</span></div>`;
      html += filtered.length
        ? filtered.map(renderItem).join('')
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
    const modItems = MODULES
      .map((m) => ({ type: 'module', mod: m, score: fuzzyScore(m, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => ({
        type: 'module',
        sectionId: x.mod.sectionId,
        icon: x.mod.icon,
        title: x.mod.name,
        sub: x.mod.desc,
        tag: x.mod.ocr || x.mod.category
      }));

    const actItems = QUICK_ACTIONS
      .filter((a) => !q || a.title.toLowerCase().includes(q.toLowerCase()) || a.sub.toLowerCase().includes(q.toLowerCase()))
      .map((a) => ({ ...a, tag: a.sub }));

    cmdResults = q ? [...modItems, ...actItems].slice(0, 14) : [...modItems.slice(0, 10), ...actItems];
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
    UI.toast(`Theme: ${next === 'light' ? 'Light' : 'Dark'}`, 'info', 1600);
  }

  function toggleDensity() {
    const next = S.getPrefs().density === 'compact' ? 'comfortable' : 'compact';
    S.updatePrefs({ density: next });
    updatePrefsBadges();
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
        removeWorkspacePanel(closeBtn.dataset.close);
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
    $('tbRoomBtn')?.addEventListener('click', () => window.openRoomModal());
    $('tbNotesBtn')?.addEventListener('click', () => toggleNotesDrawer());
    $('tbUndoBtn')?.addEventListener('click', () => S.undo(S.getPrefs().activeSection));
    $('tbRedoBtn')?.addEventListener('click', () => S.redo(S.getPrefs().activeSection));
    $('tbThemeBtn')?.addEventListener('click', toggleTheme);
    $('tbDensityBtn')?.addEventListener('click', toggleDensity);
    $('tbZenBtn')?.addEventListener('click', toggleZen);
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

    // Global Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      const combo = formatKeyCombo(e);
      const sc = S.getPrefs().shortcuts || {};

      if (e.key === 'Escape') {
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
    setupBindings();
    updatePrefsBadges();

    const prefs = S.getPrefs();
    renderTopbarMode();
    if (prefs.mode === 'workspace') {
      renderWorkspacePanels();
    } else {
      openModule(prefs.activeSection || 'solverSection', { skipScroll: true });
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
